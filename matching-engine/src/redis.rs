use redis::{
    AsyncCommands, RedisResult,
    aio::MultiplexedConnection,
    streams::{StreamId, StreamReadOptions, StreamReadReply},
};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Debug)]
pub struct StreamEntry {
    pub id: String,
    pub fields: HashMap<String, redis::Value>,
}

pub struct RedisStreamWorker {
    con: MultiplexedConnection,
    pub stream_key: String,
    pub group_name: String,
    pub consumer_name: String,
}

impl RedisStreamWorker {
    pub fn new(
        con: MultiplexedConnection,
        stream_key: impl Into<String>,
        group_name: impl Into<String>,
        consumer_name: impl Into<String>,
    ) -> Self {
        Self {
            con,
            stream_key: stream_key.into(),
            group_name: group_name.into(),
            consumer_name: consumer_name.into(),
        }
    }

    pub async fn init(&mut self) -> RedisResult<()> {
        let res: RedisResult<()> = redis::cmd("XGROUP")
            .arg("CREATE")
            .arg(&self.stream_key)
            .arg(&self.group_name)
            .arg("$")
            .arg("MKSTREAM")
            .query_async(&mut self.con)
            .await;

        match res {
            Ok(_) => Ok(()),
            Err(err) if err.to_string().contains("BUSYGROUP") => Ok(()), // Group already exists
            Err(err) => Err(err),
        }
    }

    pub async fn read_batch(
        &mut self,
        batch_size: usize,
        block_ms: usize,
    ) -> RedisResult<Vec<StreamEntry>> {
        let opts = StreamReadOptions::default()
            .group(&self.group_name, &self.consumer_name)
            .count(batch_size)
            .block(block_ms);

        let reply: StreamReadReply = self
            .con
            .xread_options(&[&self.stream_key], &[">"], &opts)
            .await?;

        let mut entries = Vec::new();
        for key in reply.keys {
            for StreamId { id, map } in key.ids {
                entries.push(StreamEntry { id, fields: map });
            }
        }
        Ok(entries)
    }

    /// 3. Bulk ACK: Acknowledges one or many message IDs in a single command.
    pub async fn ack(&mut self, ids: &[impl AsRef<str>]) -> RedisResult<usize> {
        if ids.is_empty() {
            return Ok(0);
        }

        let id_refs: Vec<&str> = ids.iter().map(|s| s.as_ref()).collect();
        self.con
            .xack(&self.stream_key, &self.group_name, &id_refs)
            .await
    }

    /// 4. Publish JSON response to a Redis Pub/Sub channel.
    /// Returns the number of subscribers that received the message.
    pub async fn publish_event(&mut self, channel: &str, payload: &Value) -> RedisResult<usize> {
        self.con.publish(channel, payload.to_string()).await
    }

    pub  fn clone_with_new_connection(&self)->Self{
        Self{
            con : self.con.clone(),
            consumer_name : self.consumer_name.clone(),
            group_name: self.group_name.clone(),
            stream_key: self.stream_key.clone()
        }
    }

}
