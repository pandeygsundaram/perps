use std::sync::Arc;

use axum::{
    extract::{
        State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    response::IntoResponse,
};
use futures_util::{SinkExt, StreamExt};
use tokio::sync::{mpsc, watch};

use crate::{
    AppState,
    types::{ClientMessage, WsMethod},
};

const OUTBOUND_CAPACITY: usize = 256;

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    State(app_state): State<AppState>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, app_state))
}

async fn handle_socket(socket: WebSocket, app_state: AppState) {
    let (mut sender, mut receiver) = socket.split();
    let (tx, mut rx) = mpsc::channel::<Arc<str>>(OUTBOUND_CAPACITY);
    let (overloaded, mut overload) = watch::channel(false);
    let user_id = app_state.user_state.write().await.add_user(tx, overloaded);
    tokio::select! {
        _ = async {
            while let Some(Ok(message)) = receiver.next().await {
                match message {
                    Message::Text(text) => {
                        let Ok(client) = serde_json::from_str::<ClientMessage>(&text) else {
                            eprintln!("ws-server invalid client message user_id={user_id}");
                            break;
                        };
                        let mut subscriptions = app_state.subscription_state.write().await;
                        for channel in client.params {
                            match client.method {
                                WsMethod::Subscribe => subscriptions.subscribe(user_id, channel),
                                WsMethod::Unsubscribe => subscriptions.unsubscribe(user_id, channel),
                            }
                        }
                    }
                    Message::Close(_) => break,
                    _ => {}
                }
            }
        } => {},
        _ = async {
            while let Some(event) = rx.recv().await {
                if sender.send(Message::Text(event.as_ref().into())).await.is_err() {
                    break;
                }
            }
        } => {},
        _ = overload.wait_for(|overloaded| *overloaded) => {
            eprintln!("ws-server disconnected slow subscriber user_id={user_id}");
        }
    }
    app_state
        .subscription_state
        .write()
        .await
        .connection_left(user_id)
        .await;
    app_state.user_state.write().await.remove_user(user_id);
}
