/**
 * @chatscan/schema — the manifest format the ChatScan app writes into the
 * synced folder and the ChatScan plugin reads back. The two are built from
 * this one definition so they never disagree about a document's shape.
 */
export * from './common.js';
export * from './capture.js';
