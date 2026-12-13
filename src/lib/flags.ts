// Features that are built but not open yet.
//
// The assistant is finished and tested up to the network call; it waits here
// until he decides to switch it on. Flipping this one line opens it, with no
// other change anywhere: the nav item, the panel and the settings all follow it.
export const ASSISTANT_LIVE = false;

// The email-to-order piece: an email arrives with what the customer wants, and
// it becomes an order with a line for each item. It needs his mailbox connected
// and a server to read it, so it waits here.
export const ORDERS_LIVE = false;

// Email confirmation on the server account. It is off on the project today, so a
// new account gets a session straight away. The waiting screen stays in the code
// behind this flag: turning confirmation back on with a real mailbox is this one
// line, with no rebuilding of the screen.
export const CONFIRM_EMAIL = false;
