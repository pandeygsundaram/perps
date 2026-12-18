use std::collections::{HashMap, VecDeque};

use shared_types::exchange::Side;

use crate::book::Book;
use tokio::sync::{mpsc, oneshot};

type Plan = (Book, VecDeque<String>);

struct Work {
    book: Book,
    side: Side,
    limit: i64,
    reply: oneshot::Sender<Plan>,
}

#[derive(Default)]
pub struct MarketWorkers(HashMap<String, mpsc::Sender<Work>>);

impl MarketWorkers {
    pub async fn plan(
        &mut self,
        market: &str,
        book: Book,
        side: Side,
        limit: i64,
    ) -> Result<Plan, String> {
        let worker = self.0.entry(market.to_owned()).or_insert_with(|| {
            let (tx, mut rx) = mpsc::channel::<Work>(1);
            let name = market.to_owned();
            tokio::spawn(async move {
                eprintln!("engine order-book worker started market={name}");
                while let Some(work) = rx.recv().await {
                    let order_ids = work.book.matchable(work.side, work.limit);
                    let _ = work.reply.send((work.book, order_ids));
                }
            });
            tx
        });
        let (reply, result) = oneshot::channel();
        worker
            .send(Work {
                book,
                side,
                limit,
                reply,
            })
            .await
            .map_err(|_| "market worker unavailable")?;
        result.await.map_err(|_| "market worker stopped".into())
    }
}
