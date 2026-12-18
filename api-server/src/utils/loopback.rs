use futures_util::StreamExt;
use redis::AsyncCommands;
use shared_types::exchange::{COMMANDS, Command, REPLIES, Reply, Request};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::{RwLock, oneshot};

type Pending = Arc<Mutex<HashMap<String, oneshot::Sender<Reply>>>>;

#[derive(Clone)]
pub struct Loopback {
    client: redis::Client,
    writer: Arc<RwLock<(u64, redis::aio::MultiplexedConnection)>>,
    pending: Pending,
}

pub enum Error {
    Redis(redis::RedisError),
    Timeout,
    Disconnected,
    Rejected(String),
}

struct Waiter {
    id: String,
    pending: Pending,
}

impl Drop for Waiter {
    fn drop(&mut self) {
        self.pending
            .lock()
            .expect("pending requests lock")
            .remove(&self.id);
    }
}

impl Loopback {
    pub async fn connect(client: redis::Client) -> redis::RedisResult<Self> {
        let writer = client.get_multiplexed_async_connection().await?;
        let mut subscriber = client.get_async_pubsub().await?;
        subscriber.subscribe(REPLIES).await?;
        let pending = Pending::default();
        let waiting = pending.clone();
        let writer = Arc::new(RwLock::new((0_u64, writer)));
        let refreshing = writer.clone();
        let reconnect = client.clone();
        tokio::spawn(async move {
            loop {
                let mut messages = subscriber.on_message();
                while let Some(message) = messages.next().await {
                    let reply = serde_json::from_slice::<Reply>(message.get_payload_bytes());
                    match reply {
                        Ok(reply) => {
                            if let Some(sender) = waiting
                                .lock()
                                .expect("pending requests lock")
                                .remove(&reply.request_id)
                            {
                                let _ = sender.send(reply);
                            }
                        }
                        Err(error) => eprintln!("api malformed engine reply error={error}"),
                    }
                }
                drop(messages);
                waiting.lock().expect("pending requests lock").clear();
                eprintln!("api engine reply listener disconnected");
                loop {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    match reconnect.get_async_pubsub().await {
                        Ok(mut connection) => match connection.subscribe(REPLIES).await {
                            Ok(()) => match reconnect.get_multiplexed_async_connection().await {
                                Ok(connection_writer) => {
                                    let mut current = refreshing.write().await;
                                    *current = (current.0.wrapping_add(1), connection_writer);
                                    subscriber = connection;
                                    eprintln!("api engine reply listener reconnected");
                                    break;
                                }
                                Err(error) => {
                                    eprintln!("api command connection failed error={error}")
                                }
                            },
                            Err(error) => eprintln!("api reply subscription failed error={error}"),
                        },
                        Err(error) => eprintln!("api reply connection failed error={error}"),
                    }
                }
            }
        });
        Ok(Self {
            client,
            writer,
            pending,
        })
    }

    pub async fn send(
        &self,
        user_id: i32,
        request_id: Option<String>,
        command: Command,
    ) -> Result<serde_json::Value, Error> {
        let id = format!("{user_id}:{}", uuid::Uuid::new_v4());
        let request = Request {
            user_id,
            request_id: id.clone(),
            idempotency_key: request_id.map(|key| format!("{user_id}:{key}")),
            command,
        };
        let payload = serde_json::to_string(&request).expect("serializable command");
        let (tx, rx) = oneshot::channel();
        self.pending
            .lock()
            .expect("pending requests lock")
            .insert(id.clone(), tx);
        let _waiter = Waiter {
            id,
            pending: self.pending.clone(),
        };
        tokio::time::timeout(Duration::from_secs(10), async {
            let (generation, mut writer) = self.writer.read().await.clone();
            let result: redis::RedisResult<String> =
                writer.xadd(COMMANDS, "*", &[("payload", payload)]).await;
            if let Err(error) = result {
                if error.is_io_error() {
                    let mut current = self.writer.write().await;
                    if current.0 == generation {
                        if let Ok(replacement) =
                            self.client.get_multiplexed_async_connection().await
                        {
                            *current = (generation.wrapping_add(1), replacement);
                        }
                    }
                }
                // A lost connection can hide a successful append. Let the caller
                // retry with the same idempotency key instead of appending twice here.
                return Err(Error::Redis(error));
            }
            rx.await
                .map_err(|_| Error::Disconnected)?
                .result
                .map_err(Error::Rejected)
        })
        .await
        .map_err(|_| Error::Timeout)?
    }
}
