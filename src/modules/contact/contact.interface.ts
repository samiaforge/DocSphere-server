import type { ObjectId } from "mongodb";

export type ContactTicketStatus = "new" | "read" | "resolved";

export interface ContactTicket {
  _id?: ObjectId;
  name: string;
  email: string;
  subject: string;
  message: string;
  status: ContactTicketStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface ContactTicketPublicView {
  _id: ObjectId;
  name: string;
  email: string;
  subject: string;
  message: string;
  status: ContactTicketStatus;
  createdAt: Date;
}
