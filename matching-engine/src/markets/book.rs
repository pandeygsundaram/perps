use std::collections::{BTreeMap, HashMap, VecDeque};

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use shared_types::exchange::{DepthLevel, Order, Side};

type Levels = BTreeMap<i64, BTreeMap<u64, String>>;

#[derive(Clone, Default)]
pub struct Book {
    orders: HashMap<String, (u64, Order)>,
    bids: Levels,
    asks: Levels,
    reduce_only: BTreeMap<u64, String>,
    next_priority: u64,
}

impl Book {
    pub fn get(&self, id: &str) -> Option<&Order> {
        self.orders.get(id).map(|(_, order)| order)
    }

    pub fn push(&mut self, order: Order) {
        let priority = self.next_priority;
        self.next_priority += 1;
        self.restore(priority, order);
    }

    pub fn restore(&mut self, priority: u64, order: Order) {
        let id = order.id.clone();
        self.levels_mut(order.input.side)
            .entry(order.input.price)
            .or_default()
            .insert(priority, id.clone());
        if order.input.reduce_only {
            self.reduce_only.insert(priority, id.clone());
        }
        self.orders.insert(id, (priority, order));
    }

    pub fn remove(&mut self, id: &str) -> Option<(u64, Order)> {
        let (priority, order) = self.orders.remove(id)?;
        let levels = self.levels_mut(order.input.side);
        if let Some(level) = levels.get_mut(&order.input.price) {
            level.remove(&priority);
            if level.is_empty() {
                levels.remove(&order.input.price);
            }
        }
        if order.input.reduce_only {
            self.reduce_only.remove(&priority);
        }
        Some((priority, order))
    }

    fn levels_mut(&mut self, side: Side) -> &mut Levels {
        match side {
            Side::Long => &mut self.bids,
            Side::Short => &mut self.asks,
        }
    }

    pub fn matchable(&self, side: Side, limit: i64) -> VecDeque<String> {
        match side {
            Side::Long => self
                .asks
                .range(..=limit)
                .flat_map(|(_, level)| level.values())
                .cloned()
                .collect(),
            Side::Short => self
                .bids
                .range(limit..)
                .rev()
                .flat_map(|(_, level)| level.values())
                .cloned()
                .collect(),
        }
    }

    pub fn depth(&self) -> (Vec<DepthLevel>, Vec<DepthLevel>) {
        let level = |(&price, orders): (&i64, &BTreeMap<u64, String>)| {
            let quantity = orders
                .values()
                .filter_map(|id| self.get(id))
                .fold(0i64, |sum, order| {
                    sum.saturating_add(order.input.qty - order.filled_qty)
                });
            DepthLevel { price, quantity }
        };
        (
            self.bids.iter().rev().take(50).map(level).collect(),
            self.asks.iter().take(50).map(level).collect(),
        )
    }

    pub fn user_orders_newest_first(&self, user: i32) -> Vec<String> {
        let mut orders = self
            .orders
            .values()
            .filter(|(_, order)| order.user_id == user)
            .collect::<Vec<_>>();
        orders.sort_unstable_by_key(|(priority, _)| std::cmp::Reverse(*priority));
        orders
            .into_iter()
            .map(|(_, order)| order.id.clone())
            .collect()
    }

    pub fn stale_reductions(&self, mut stale: impl FnMut(&Order) -> bool) -> Vec<String> {
        self.reduce_only
            .values()
            .rev()
            .filter(|id| self.get(id).is_some_and(&mut stale))
            .cloned()
            .collect()
    }
}

impl Serialize for Book {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        // Preserve the old on-disk order array and reconstruct indexes at startup.
        let mut orders = self.orders.values().collect::<Vec<_>>();
        orders.sort_unstable_by_key(|(priority, _)| *priority);
        serializer.collect_seq(orders.into_iter().map(|(_, order)| order))
    }
}

impl<'de> Deserialize<'de> for Book {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let mut book = Self::default();
        for order in Vec::<Order>::deserialize(deserializer)? {
            if book.get(&order.id).is_some() {
                return Err(serde::de::Error::custom("duplicate order ID in snapshot"));
            }
            book.push(order);
        }
        Ok(book)
    }
}
