import type { Collection, Db, IndexDescription } from "mongodb";
import type { ContactTicket } from "./contact.interface.js";

export const CONTACT_TICKET_COLLECTION = "contact_tickets" as const;

export const contactTicketIndexes: IndexDescription[] = [
  {
    key: { createdAt: -1 },
    name: "idx_contact_tickets_createdAt_desc",
  },
  {
    key: { status: 1, createdAt: -1 },
    name: "idx_contact_tickets_status_createdAt_desc",
  },
];

export const getContactTicketCollection = (
  db: Db,
): Collection<ContactTicket> => {
  return db.collection<ContactTicket>(CONTACT_TICKET_COLLECTION);
};

export const ensureContactTicketIndexes = async (db: Db): Promise<void> => {
  await getContactTicketCollection(db).createIndexes(contactTicketIndexes);
};
