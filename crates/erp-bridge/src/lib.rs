//! Lets an ERP send print jobs to this computer.
//!
//! The app opens the connection, so nothing has to be open in the router. The
//! messages are in `contract/`, free for anyone who wants to build another ERP.
//! The ERP says what to print; slicing, the bed and the printer stay here.

mod address;
mod journal;
mod link;
pub mod protocol;

pub use address::{Address, AddressError};
pub use journal::{Change, Job, Journal, JournalError, Plan};
pub use link::{
    Company, Device, Event, LinkError, Ordered, Quote, Server, Shared, Status, TokenSource, run,
};
