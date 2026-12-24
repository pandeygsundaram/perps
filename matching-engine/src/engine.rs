use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use shared_types::exchange::*;
use std::collections::{BTreeMap, HashMap};

use crate::{book::Book, matcher::MarketWorkers};

type EngineResult<T> = Result<T, String>;

#[derive(Clone, Serialize, Deserialize)]
pub struct Market {
    pub mark: i64,
    #[serde(default)]
    pub mark_timestamp: i64,
    #[serde(default)]
    pub funding_period: i64,
    pub max_leverage: i64,
    pub book: Book,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct State {
    pub sequence: u64,
    pub markets: BTreeMap<String, Market>,
    #[serde(default)]
    triggers: BTreeMap<String, Trigger>,
    balances: HashMap<i32, Balance>,
    positions: BTreeMap<String, BTreeMap<i32, Position>>,
}

impl Default for State {
    fn default() -> Self {
        Self {
            sequence: 0,
            markets: ["BTCUSDT", "SOLUSDC", "ETHUSDT"]
                .into_iter()
                .map(|name| {
                    (
                        name.to_string(),
                        Market {
                            mark: 0,
                            mark_timestamp: 0,
                            funding_period: 0,
                            max_leverage: 10,
                            book: Book::default(),
                        },
                    )
                })
                .collect(),
            balances: HashMap::new(),
            triggers: BTreeMap::new(),
            positions: BTreeMap::new(),
        }
    }
}

fn checked(value: i128) -> EngineResult<i64> {
    i64::try_from(value).map_err(|_| "amount exceeds supported range".into())
}

fn margin(price: i64, qty: i64, leverage: i64) -> EngineResult<i64> {
    checked((i128::from(price) * i128::from(qty) + i128::from(leverage - 1)) / i128::from(leverage))
}

fn valid_market(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 32
        && name
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
}

impl Market {
    pub fn depth(&self, symbol: &str, timestamp: i64) -> Depth {
        let (bids, asks) = self.book.depth();
        Depth {
            symbol: symbol.to_string(),
            bids,
            asks,
            timestamps: u64::try_from(timestamp).unwrap_or_default(),
        }
    }
}

impl State {
    pub async fn apply(
        &mut self,
        request: Request,
        now: i64,
        events: &mut Vec<EventData>,
        workers: &mut MarketWorkers,
    ) -> EngineResult<Value> {
        let user = request.user_id;
        let system_command = matches!(
            request.command,
            Command::MarkPrice { .. }
                | Command::AddMarket { .. }
                | Command::ApplyFunding { .. }
                | Command::DemoMarketTick { .. }
        );
        let public_query = matches!(
            request.command,
            Command::GetOrderbook { .. } | Command::GetMarkets
        );
        if (system_command && user != 0) || (!system_command && !public_query && user <= 0) {
            return Err("invalid command principal".into());
        }
        match request.command {
            Command::GetMarkets => Ok(json!(self.markets.iter().map(|(symbol, market)| {
                let mark = (market.mark > 0 && market.mark_timestamp >= now.saturating_sub(30_000))
                    .then_some(market.mark);
                json!({"symbol": symbol, "mark_price": mark, "max_leverage": market.max_leverage})
            }).collect::<Vec<_>>())),
            Command::DemoMarketTick {
                market,
                maker,
                taker,
                quote,
            } => {
                self.demo_tick(
                    &market,
                    maker,
                    taker,
                    quote,
                    &request.request_id,
                    now,
                    events,
                    workers,
                )
                .await
            }
            Command::GetBalance => Ok(json!(self.balances.get(&user).copied().unwrap_or_default())),
            Command::AddBalance { amount } | Command::WithdrawBalance { amount } => {
                if amount <= 0 {
                    return Err("amount must be positive".into());
                }
                let credit = matches!(request.command, Command::AddBalance { .. });
                let delta = if credit { amount } else { -amount };
                let balance = self.balances.entry(user).or_default();
                balance.available = balance
                    .available
                    .checked_add(delta)
                    .filter(|value| *value >= 0)
                    .ok_or("insufficient available balance or amount overflow")?;
                balance
                    .available
                    .checked_add(balance.locked)
                    .ok_or("balance overflow")?;
                events.push(EventData::Ledger {
                    user_id: user,
                    market: None,
                    kind: if credit {
                        LedgerKind::Onramp
                    } else {
                        LedgerKind::Offramp
                    },
                    amount: delta,
                    balance_after: balance.available,
                });
                Ok(json!(balance))
            }
            Command::GetOrderbook { market } => Ok(json!(
                self.markets
                    .get(&market)
                    .ok_or("unknown market")?
                    .depth(&market, now)
            )),
            Command::GetPositions => {
                let positions = self
                    .positions
                    .values()
                    .filter_map(|positions| positions.get(&user))
                    .map(|position| {
                        let mark_price = self
                            .markets
                            .get(&position.market)
                            .filter(|market| {
                                market.mark > 0
                                    && market.mark_timestamp >= now.saturating_sub(30_000)
                            })
                            .map(|market| market.mark);
                        let unrealized_pnl = mark_price
                            .and_then(|price| checked(mark_to_market(position, price)).ok());
                        PositionView {
                            position: position.clone(),
                            mark_price,
                            unrealized_pnl,
                        }
                    })
                    .collect::<Vec<_>>();
                Ok(json!(positions))
            }
            Command::AddMarket {
                market,
                initial_price,
                max_leverage,
            } => {
                if !valid_market(&market)
                    || initial_price <= 0
                    || !(1..=100).contains(&max_leverage)
                {
                    return Err("invalid market configuration".into());
                }
                if self.markets.contains_key(&market) {
                    return Err("market already exists".into());
                }
                self.markets.insert(
                    market,
                    Market {
                        mark: initial_price,
                        mark_timestamp: now,
                        funding_period: 0,
                        max_leverage,
                        book: Book::default(),
                    },
                );
                Ok(json!({ "created": true }))
            }
            Command::CreateOrder(input) => {
                self.place(user, request.request_id, input, now, events, workers)
                    .await
            }
            Command::CancelOrder { order_id } => {
                for market in self.markets.values_mut() {
                    if market
                        .book
                        .get(&order_id)
                        .is_some_and(|order| order.user_id == user)
                    {
                        let (_, mut order) = market
                            .book
                            .remove(&order_id)
                            .ok_or("open order not found")?;
                        cancel(&mut self.balances, &mut order, events)?;
                        return Ok(json!(order));
                    }
                }
                Err("open order not found".into())
            }
            Command::ClosePosition {
                market,
                max_slippage,
            } => {
                let input = self.closing_order(user, market, max_slippage)?;
                self.place(user, request.request_id, input, now, events, workers)
                    .await
            }
            Command::ApplyFunding {
                market,
                period,
                rate_ppm,
            } => {
                let config = self.markets.get_mut(&market).ok_or("unknown market")?;
                if period <= config.funding_period || !(-10_000..=10_000).contains(&rate_ppm) {
                    return Err("invalid or already settled funding period or rate".into());
                }
                if config.mark <= 0 || config.mark_timestamp < now.saturating_sub(30_000) {
                    return Err("fresh mark price unavailable".into());
                }
                // Round per contract so equal aggregate long and short quantities transfer equal amounts.
                let per_contract = i128::from(config.mark) * i128::from(rate_ppm) / 1_000_000;
                if let Some(positions) = self.positions.get(&market) {
                    for position in positions.values() {
                        let amount = checked(-per_contract * i128::from(position.qty))?;
                        if amount == 0 {
                            continue;
                        }
                        let balance = self.balances.entry(position.user_id).or_default();
                        balance.available = balance
                            .available
                            .checked_add(amount)
                            .ok_or("balance overflow")?;
                        balance
                            .available
                            .checked_add(balance.locked)
                            .ok_or("balance overflow")?;
                        events.push(EventData::Ledger {
                            user_id: position.user_id,
                            market: Some(market.clone()),
                            kind: if amount > 0 {
                                LedgerKind::FundingPayment
                            } else {
                                LedgerKind::FundingDeduction
                            },
                            amount,
                            balance_after: balance.available,
                        });
                    }
                }
                config.funding_period = period;
                Ok(json!({ "period": period, "rate_ppm": rate_ppm }))
            }
            Command::AddTrigger(input) => {
                let position = self
                    .positions
                    .get(&input.market)
                    .and_then(|positions| positions.get(&user))
                    .ok_or("no open position")?;
                if input.qty <= 0
                    || input.trigger_price <= 0
                    || !(0..=2000).contains(&input.max_slippage)
                    || position.qty.signum() != input.position_side.sign()
                {
                    return Err("invalid trigger for current position".into());
                }
                let trigger = Trigger {
                    id: request.request_id,
                    user_id: user,
                    input,
                };
                let result = json!(trigger);
                self.triggers.insert(trigger.id.clone(), trigger);
                Ok(result)
            }
            Command::CancelTrigger { trigger_id } => {
                if !self
                    .triggers
                    .get(&trigger_id)
                    .is_some_and(|trigger| trigger.user_id == user)
                {
                    return Err("trigger not found".into());
                }
                self.triggers.remove(&trigger_id);
                Ok(json!({ "cancelled": true }))
            }
            Command::GetTriggers { market } => Ok(json!(
                self.triggers
                    .values()
                    .filter(|trigger| { trigger.user_id == user && trigger.input.market == market })
                    .collect::<Vec<_>>()
            )),
            Command::MarkPrice {
                market,
                price,
                source_timestamp,
            } => {
                let observed_at = if source_timestamp == 0 {
                    now
                } else {
                    source_timestamp
                };
                self.mark_price(
                    &request.request_id,
                    market,
                    price,
                    observed_at,
                    now,
                    events,
                    workers,
                )
                .await
            }
        }
    }

    async fn mark_price(
        &mut self,
        request_id: &str,
        market: String,
        price: i64,
        observed_at: i64,
        now: i64,
        events: &mut Vec<EventData>,
        workers: &mut MarketWorkers,
    ) -> EngineResult<Value> {
        if price <= 0
            || observed_at > now.saturating_add(5_000)
            || observed_at < now.saturating_sub(30_000)
        {
            return Err("invalid or stale mark price".into());
        }
        let book = self.markets.get_mut(&market).ok_or("unknown market")?;
        if observed_at < book.mark_timestamp {
            return Ok(json!({ "mark": book.mark }));
        }
        book.mark = price;
        book.mark_timestamp = observed_at;
        let liquidations = self
            .positions
            .get(&market)
            .into_iter()
            .flat_map(|positions| positions.values())
            .filter(|position| {
                let qty = i128::from(position.qty);
                let equity = i128::from(position.margin) + mark_to_market(position, price);
                equity <= i128::from(price) * qty.abs() / 200
            })
            .map(|position| position.user_id)
            .collect::<Vec<_>>();
        for user in liquidations {
            let mut candidate = self.clone();
            let mut updates = Vec::new();
            let attempt = async {
                let book = &mut candidate
                    .markets
                    .get_mut(&market)
                    .expect("configured market")
                    .book;
                for id in book.user_orders_newest_first(user) {
                    if let Some((_, mut order)) = book.remove(&id) {
                        cancel(&mut candidate.balances, &mut order, &mut updates)?;
                    }
                }
                let input = candidate.closing_order(user, market.clone(), 1000)?;
                candidate
                    .place(
                        user,
                        format!("{request_id}-liquidation-{user}"),
                        input,
                        now,
                        &mut updates,
                        workers,
                    )
                    .await
            }
            .await;
            match attempt {
                Ok(reply) => {
                    if reply["filled_qty"].as_i64().unwrap_or_default() > 0 {
                        updates.push(EventData::Ledger {
                            user_id: user,
                            market: Some(market.clone()),
                            kind: LedgerKind::Liquidation,
                            amount: 0,
                            balance_after: candidate.balances[&user].available,
                        });
                    } else {
                        eprintln!(
                            "engine liquidation waiting for liquidity market={market} user_id={user}"
                        );
                    }
                    *self = candidate;
                    events.extend(updates);
                }
                Err(error) => eprintln!(
                    "engine liquidation deferred market={market} user_id={user} error={error}"
                ),
            }
        }
        let ready = self
            .triggers
            .values()
            .filter(|trigger| {
                let input = &trigger.input;
                input.market == market
                    && match (input.position_side, input.trigger_type) {
                        (Side::Long, TriggerKind::StopLoss)
                        | (Side::Short, TriggerKind::TakeProfit) => price <= input.trigger_price,
                        (Side::Short, TriggerKind::StopLoss)
                        | (Side::Long, TriggerKind::TakeProfit) => price >= input.trigger_price,
                    }
            })
            .cloned()
            .collect::<Vec<_>>();
        for trigger in ready {
            let Ok(mut input) =
                self.closing_order(trigger.user_id, market.clone(), trigger.input.max_slippage)
            else {
                self.triggers.remove(&trigger.id);
                continue;
            };
            if input.side == trigger.input.position_side {
                self.triggers.remove(&trigger.id);
                continue;
            }
            input.qty = input.qty.min(trigger.input.qty);
            let mut candidate = self.clone();
            let mut updates = Vec::new();
            match candidate
                .place(
                    trigger.user_id,
                    format!("{request_id}-trigger-{}", trigger.id),
                    input,
                    now,
                    &mut updates,
                    workers,
                )
                .await
            {
                Ok(reply) => {
                    let filled = reply["filled_qty"].as_i64().unwrap_or_default();
                    if filled > 0 {
                        if let Some(active) = candidate.triggers.get_mut(&trigger.id) {
                            active.input.qty -= filled;
                            if active.input.qty <= 0 {
                                candidate.triggers.remove(&trigger.id);
                            }
                        }
                        *self = candidate;
                        events.extend(updates);
                    }
                }
                Err(error) => eprintln!(
                    "engine trigger deferred trigger_id={} error={error}",
                    trigger.id
                ),
            }
        }
        Ok(json!({ "mark": price }))
    }

    fn closing_order(
        &self,
        user_id: i32,
        market: String,
        max_slippage: i64,
    ) -> EngineResult<OrderInput> {
        let position = self
            .positions
            .get(&market)
            .and_then(|positions| positions.get(&user_id))
            .ok_or("no open position")?;
        Ok(OrderInput {
            market,
            side: if position.qty > 0 {
                Side::Short
            } else {
                Side::Long
            },
            order_type: OrderType::Market,
            price: 0,
            qty: position.qty.abs(),
            leverage: 1,
            max_slippage,
            post_only: false,
            reduce_only: true,
        })
    }

    async fn demo_tick(
        &mut self,
        symbol: &str,
        maker: i32,
        taker: i32,
        quote: bool,
        request_id: &str,
        now: i64,
        events: &mut Vec<EventData>,
        workers: &mut MarketWorkers,
    ) -> EngineResult<Value> {
        if !DEMO_MARKETS.contains(&symbol) || maker <= 0 || taker <= 0 || maker == taker {
            return Err("invalid demo market configuration".into());
        }
        let market = self.markets.entry(symbol.into()).or_insert_with(|| Market {
            mark: 0,
            mark_timestamp: 0,
            funding_period: 0,
            max_leverage: 10,
            book: Book::default(),
        });
        for id in market.book.user_orders_newest_first(maker) {
            if id.starts_with("demo-mm:") {
                let (_, mut order) = market.book.remove(&id).ok_or("missing demo quote")?;
                cancel(&mut self.balances, &mut order, events)?;
            }
        }
        if !quote || market.mark < 2 || market.mark_timestamp < now.saturating_sub(10_000) {
            return Ok(json!({"quoted": false}));
        }

        let mark = market.mark;
        let spread = (mark / 1_250).max(1);
        let (bids, asks) = market.book.depth();
        let positions = self.positions.get(symbol);
        let inventory = |user| {
            positions
                .and_then(|orders| orders.get(&user))
                .map_or(0, |p| p.qty)
        };
        let maker_inventory = inventory(maker);
        let taker_inventory = inventory(taker);
        let mut quotes = Vec::new();
        for (side, price, opposite) in [
            (Side::Long, mark - spread, asks.first()),
            (Side::Short, mark.saturating_add(spread), bids.first()),
        ] {
            let room = 3 - maker_inventory * side.sign();
            if room <= 0 || opposite.is_some_and(|level| (price - level.price) * side.sign() >= 0) {
                continue;
            }
            let available = self
                .balances
                .get(&maker)
                .map_or(0, |balance| balance.available);
            let qty = room.min(2).min(available / price);
            if qty <= 0 {
                continue;
            }
            let order = OrderInput {
                market: symbol.into(),
                side,
                price,
                qty,
                leverage: 1,
                max_slippage: 0,
                order_type: OrderType::Limit,
                post_only: true,
                reduce_only: false,
            };
            let id = format!("{request_id}:{}", side.sign());
            self.place(maker, id.clone(), order, now, events, workers)
                .await?;
            quotes.push((side, price, id));
        }

        // Trade only against this round’s own quotes. User orders retain price-time priority.
        let preferred = if taker_inventory > 0 {
            Side::Long
        } else {
            Side::Short
        };
        quotes.sort_by_key(|(side, _, _)| *side != preferred);
        for (side, price, id) in quotes {
            let taker_side = if side == Side::Long {
                Side::Short
            } else {
                Side::Long
            };
            if self
                .balances
                .get(&taker)
                .is_none_or(|balance| balance.available < price)
                || (taker_inventory + taker_side.sign()).abs() > 3
                || self.markets[symbol]
                    .book
                    .matchable(taker_side, price)
                    .front()
                    != Some(&id)
            {
                continue;
            }
            self.place(
                taker,
                format!("{request_id}:take"),
                OrderInput {
                    market: symbol.into(),
                    side: taker_side,
                    price,
                    qty: 1,
                    leverage: 1,
                    max_slippage: 0,
                    order_type: OrderType::Limit,
                    post_only: false,
                    reduce_only: false,
                },
                now,
                events,
                workers,
            )
            .await?;
            break;
        }
        Ok(json!({"quoted": true}))
    }

    async fn place(
        &mut self,
        user_id: i32,
        id: String,
        mut input: OrderInput,
        now: i64,
        events: &mut Vec<EventData>,
        workers: &mut MarketWorkers,
    ) -> EngineResult<Value> {
        let market = self
            .markets
            .get_mut(&input.market)
            .ok_or("unknown market")?;
        if input.qty <= 0
            || !(1..=market.max_leverage).contains(&input.leverage)
            || !(0..=2_000).contains(&input.max_slippage)
        {
            return Err("invalid quantity, leverage or slippage".into());
        }
        if market.book.get(&id).is_some() {
            return Err("order identifier already exists".into());
        }
        let positions = self.positions.entry(input.market.clone()).or_default();
        let reference = market.mark;
        input.price = match input.order_type {
            OrderType::Limit if input.price > 0 => input.price,
            OrderType::Limit => return Err("limit price must be positive".into()),
            OrderType::Market if input.post_only => {
                return Err("market orders cannot be post-only".into());
            }
            OrderType::Market
                if reference <= 0 || market.mark_timestamp < now.saturating_sub(30_000) =>
            {
                return Err("fresh mark price unavailable".into());
            }
            OrderType::Market => checked(
                i128::from(reference) * i128::from(10_000 + input.side.sign() * input.max_slippage)
                    / 10_000,
            )?
            .max(1),
        };
        if input.reduce_only {
            input.qty = input.qty.min(reducible(positions, user_id, input.side));
            if input.qty == 0 {
                return Err("reduce-only requires an opposing position".into());
            }
        }
        let (book, mut candidates) = workers
            .plan(
                &input.market,
                std::mem::take(&mut market.book),
                input.side,
                input.price,
            )
            .await?;
        market.book = book;
        if input.post_only && !candidates.is_empty() {
            return Err("post-only order would cross".into());
        }
        let mut incoming = Order {
            id,
            user_id,
            input,
            filled_qty: 0,
            status: Status::Open,
            reserved: 0,
            created_at: now,
        };
        if !incoming.input.reduce_only {
            // A sell can execute above its limit. Reserve against the highest eligible bid
            // so execution at a better price does not fail its own margin check.
            let best_bid = candidates
                .front()
                .and_then(|id| market.book.get(id))
                .map_or(0, |order| order.input.price);
            let reserve_price = if incoming.input.side == Side::Short {
                incoming.input.price.max(best_bid)
            } else {
                incoming.input.price
            };
            let per_contract = margin(reserve_price, 1, incoming.input.leverage)?;
            let reserve = checked(i128::from(per_contract) * i128::from(incoming.input.qty))?;
            move_margin(&mut self.balances, user_id, reserve)?;
            incoming.reserved = reserve;
        }
        while incoming.filled_qty < incoming.input.qty {
            let Some(id) = candidates.pop_front() else {
                break;
            };
            let (priority, mut maker) = market
                .book
                .remove(&id)
                .ok_or("market worker returned an unknown order")?;
            if maker.user_id == user_id {
                if incoming.filled_qty == 0 {
                    return Err("self-trade prevented".into());
                }
                market.book.restore(priority, maker);
                cancel(&mut self.balances, &mut incoming, events)?;
                break;
            }
            let maker_remaining = remaining(&maker, positions);
            if maker_remaining == 0 {
                cancel(&mut self.balances, &mut maker, events)?;
                continue;
            }
            let qty = maker_remaining.min(remaining(&incoming, positions));
            if qty == 0 {
                market.book.restore(priority, maker);
                break;
            }
            let price = maker.input.price;
            for order in [&mut maker, &mut incoming] {
                settle_fill(&mut self.balances, positions, order, price, qty, events)?;
                events.push(EventData::Order(order.clone()));
            }
            events.push(EventData::Fill(Fill {
                market: incoming.input.market.clone(),
                maker_id: maker.user_id,
                taker_id: user_id,
                maker_order_id: maker.id.clone(),
                taker_order_id: incoming.id.clone(),
                side: incoming.input.side,
                price,
                qty,
            }));
            if maker.status != Status::Filled {
                if remaining(&maker, positions) == 0 {
                    cancel(&mut self.balances, &mut maker, events)?;
                } else {
                    market.book.restore(priority, maker);
                }
            }
        }
        if !matches!(incoming.status, Status::Filled | Status::Cancelled) {
            if incoming.input.order_type == OrderType::Market
                || remaining(&incoming, positions) == 0
            {
                cancel(&mut self.balances, &mut incoming, events)?;
            } else {
                if !incoming.input.reduce_only {
                    let per_contract = margin(incoming.input.price, 1, incoming.input.leverage)?;
                    let rest = checked(
                        i128::from(per_contract)
                            * i128::from(incoming.input.qty - incoming.filled_qty),
                    )?;
                    move_margin(&mut self.balances, user_id, rest - incoming.reserved)?;
                    incoming.reserved = rest;
                }
                market.book.push(incoming.clone());
                events.push(EventData::Order(incoming.clone()));
            }
        }
        for stale in market
            .book
            .stale_reductions(|order| remaining(order, positions) == 0)
        {
            if let Some((_, mut order)) = market.book.remove(&stale) {
                cancel(&mut self.balances, &mut order, events)?;
            }
        }
        self.triggers.retain(|_, trigger| {
            trigger.input.market != incoming.input.market
                || positions.get(&trigger.user_id).is_some_and(|position| {
                    position.qty.signum() == trigger.input.position_side.sign()
                })
        });
        Ok(json!(incoming))
    }
}

fn reducible(positions: &BTreeMap<i32, Position>, user: i32, side: Side) -> i64 {
    positions
        .get(&user)
        .filter(|position| position.qty.signum() != side.sign())
        .map_or(0, |position| position.qty.abs())
}

fn remaining(order: &Order, positions: &BTreeMap<i32, Position>) -> i64 {
    let qty = order.input.qty - order.filled_qty;
    if order.input.reduce_only {
        qty.min(reducible(positions, order.user_id, order.input.side))
    } else {
        qty
    }
}

fn move_margin(balances: &mut HashMap<i32, Balance>, user: i32, lock: i64) -> EngineResult<()> {
    let balance = balances.entry(user).or_default();
    balance.available = balance
        .available
        .checked_sub(lock)
        .filter(|available| lock <= 0 || *available >= 0)
        .ok_or("insufficient available margin")?;
    balance.locked = balance
        .locked
        .checked_add(lock)
        .filter(|locked| *locked >= 0)
        .ok_or("invalid locked margin")?;
    Ok(())
}

fn cancel(
    balances: &mut HashMap<i32, Balance>,
    order: &mut Order,
    events: &mut Vec<EventData>,
) -> EngineResult<()> {
    move_margin(balances, order.user_id, -order.reserved)?;
    order.reserved = 0;
    order.status = Status::Cancelled;
    events.push(EventData::Order(order.clone()));
    Ok(())
}

fn entry_notional(position: &Position) -> i128 {
    position
        .entry_notional
        .map(i128::from)
        .unwrap_or_else(|| i128::from(position.entry_price) * i128::from(position.qty.abs()))
}

fn mark_to_market(position: &Position, price: i64) -> i128 {
    (i128::from(price) * i128::from(position.qty.abs()) - entry_notional(position))
        * i128::from(position.qty.signum())
}

fn settle_fill(
    balances: &mut HashMap<i32, Balance>,
    positions: &mut BTreeMap<i32, Position>,
    order: &mut Order,
    price: i64,
    qty: i64,
    events: &mut Vec<EventData>,
) -> EngineResult<()> {
    let outstanding = order.input.qty - order.filled_qty;
    let released = checked(i128::from(order.reserved) * i128::from(qty) / i128::from(outstanding))?;
    order.reserved -= released;
    move_margin(balances, order.user_id, -released)?;
    let position = positions.entry(order.user_id).or_insert_with(|| Position {
        user_id: order.user_id,
        market: order.input.market.clone(),
        qty: 0,
        margin: 0,
        entry_price: 0,
        entry_notional: Some(0),
    });
    let sign = order.input.side.sign();
    let closing = if position.qty.signum() == -sign {
        qty.min(position.qty.abs())
    } else {
        0
    };
    if closing > 0 {
        let unlocked = checked(
            i128::from(position.margin) * i128::from(closing) / i128::from(position.qty.abs()),
        )?;
        position.margin -= unlocked;
        move_margin(balances, order.user_id, -unlocked)?;
        let cost = i128::from(checked(entry_notional(position))?);
        let closed_cost = cost * i128::from(closing) / i128::from(position.qty.abs());
        let pnl =
            checked((i128::from(price) * i128::from(closing) - closed_cost) * i128::from(-sign))?;
        position.entry_notional = Some(checked(cost - closed_cost)?);
        let balance = balances.entry(order.user_id).or_default();
        balance.available = balance
            .available
            .checked_add(pnl)
            .ok_or("balance overflow")?;
        balance
            .available
            .checked_add(balance.locked)
            .ok_or("balance overflow")?;
        position.qty += sign * closing;
        if position.qty != 0 {
            position.entry_price = position.entry_notional.unwrap_or_default() / position.qty.abs();
        }
        events.push(EventData::Ledger {
            user_id: order.user_id,
            market: Some(order.input.market.clone()),
            kind: LedgerKind::RealizedPnl,
            amount: pnl,
            balance_after: balance.available,
        });
    }
    let opening = qty - closing;
    if opening > 0 {
        let required = margin(price, opening, order.input.leverage)?;
        move_margin(balances, order.user_id, required)?;
        let new_qty = position
            .qty
            .checked_add(sign * opening)
            .filter(|qty| *qty != i64::MIN)
            .ok_or("position overflow")?;
        let cost = checked(entry_notional(position) + i128::from(price) * i128::from(opening))?;
        position.entry_notional = Some(cost);
        position.entry_price = cost / new_qty.abs();
        position.qty = new_qty;
        position.margin = position
            .margin
            .checked_add(required)
            .ok_or("margin overflow")?;
    }
    events.push(EventData::Position(position.clone()));
    if position.qty == 0 {
        positions.remove(&order.user_id);
    }
    order.filled_qty += qty;
    order.status = if order.filled_qty == order.input.qty {
        Status::Filled
    } else {
        Status::PartiallyFilled
    };
    Ok(())
}
