use std::sync::Arc;

use futures_util::StreamExt;

use crate::{
    subscription_manager::SubscriptionManager, types::MarketEvents, user_manager::UserManager,
};

pub async fn start_redis(markets: &[String]) -> redis::RedisResult<()> {
    let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into());
    let client = redis::Client::open(url)?;
    let mut pubsub = client.get_async_pubsub().await?;
    for market in markets {
        for event in ["trades", "depth", "ticker", "derivativeticker"] {
            pubsub.subscribe(format!("{event}.{market}")).await?;
        }
    }
    eprintln!("ws-server redis subscriptions ready");
    let mut messages = pubsub.on_message();
    while let Some(message) = messages.next().await {
        let channel = message.get_channel_name();
        let event = match serde_json::from_slice::<MarketEvents>(message.get_payload_bytes()) {
            Ok(event) => event,
            Err(error) => {
                eprintln!("ws-server invalid market event channel={channel:?} error={error}");
                continue;
            }
        };
        let Ok(payload) = serde_json::to_string(&event) else {
            continue;
        };
        let payload: Arc<str> = payload.into();
        let users = SubscriptionManager::get_instance()
            .read()
            .await
            .broadcast(channel.to_owned());
        if let Ok(users) = users {
            let registry = UserManager::get_instance().read().await;
            for user in users {
                registry.emit(&user, payload.clone());
            }
        }
    }
    Ok(())
}
