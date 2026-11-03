use crate::types::{EngineEvent, EngineEventType};

mod types;

fn main() {
    println!("Hello, world!");


    // listen to the current val in the redis stream
    // match and parse to whatever type of the data it is

    // then process it on the basis of that like
    // 


    let data : EngineEvent;

    match data {
        EngineEvent { event_id, sequence, timestamp, event }=>{
            match event {
                EngineEventType::Onramp(x)=>{
                    // just save it as a transaction event
                    // not much nonsence like balances and all being maintained in the engine
                    // so we good with that


                },
                EngineEventType::Offramp(x)=>{

                    // yep yet another balance change event,
                    // save it as a some kinda 

                },
                EngineEventType::Fill(x)=>{
                    // fill is a table in the db
                    // so insgest it like that
                    // table already exists


                },
                EngineEventType::FundingPayment(x)=>{

                    // this is also going in as a transaction type
                    // but more like enginer transaction

                },
                EngineEventType::Adl(x)=>{
                    // gonna leave it todo for now
                    // yeah if adl is done then the engine just deleverages the system right
                    // so yea at max going to be a transaction


                },
                EngineEventType::Candle(x)=>{

                    // this gets it's own processing head
                    // it is going inside the timeseries db so yeah

                },
                EngineEventType::Liquidation(x)=>{
                    // now this one
                    // so basically this one is going to be 
                    // what??? another transaction type that's it


                },
                EngineEventType::Order(x)=>{
                    // yea this is going to be created from the 
                    // 


                },
                EngineEventType::Ticker(x)=>{
                    // idk what the fuck this one is for
                    // it just existence 



                },
            }
        }
    }



}





// so basically what am i going to do with this one

// there is stream 
// which is what??
// is it the freaking the bloody what ???
// umm so this is basically what??? 


// pick up stuff from the db-processor
// pick up the fills and add them in the db
// add the stuff in the transactions 
// 
