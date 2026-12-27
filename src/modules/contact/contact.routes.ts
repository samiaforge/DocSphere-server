import { Router } from "express";
import { createContactMessage } from "./contact.controller.js";

export const contactRouter = Router();

// Public contact form submission (no authentication required).
contactRouter.post("/", createContactMessage);

export default contactRouter;
