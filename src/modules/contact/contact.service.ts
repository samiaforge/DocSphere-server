import type { Db, WithId } from "mongodb";
import type { ContactTicket, ContactTicketPublicView } from "./contact.interface.js";
import { getContactTicketCollection } from "./contact.model.js";
import type { ContactCreatePayload } from "./contact.validation.js";

export type ContactServiceErrorCode =
  | "VALIDATION_ERROR"
  | "INTERNAL_ERROR";

export class ContactServiceError extends Error {
  statusCode: number;
  code: ContactServiceErrorCode;
  details?: unknown;

  constructor(
    statusCode: number,
    code: ContactServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ContactServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const toPublicView = (
  ticket: WithId<ContactTicket>,
): ContactTicketPublicView => ({
  _id: ticket._id,
  name: ticket.name,
  email: ticket.email,
  subject: ticket.subject,
  message: ticket.message,
  status: ticket.status,
  createdAt: ticket.createdAt,
});

export const createContactTicket = async (
  db: Db,
  payload: ContactCreatePayload,
): Promise<ContactTicketPublicView> => {
  const collection = getContactTicketCollection(db);
  const now = new Date();

  // Phone is accepted by validation (for form compatibility) but only the
  // requested fields are persisted on the ticket record.
  const document: ContactTicket = {
    name: payload.name,
    email: payload.email,
    subject: payload.subject,
    message: payload.message,
    status: "new",
    createdAt: now,
    updatedAt: now,
  };

  const result = await collection.insertOne(document);

  return toPublicView({ ...document, _id: result.insertedId });
};
