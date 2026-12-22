import type { Request } from "express";
import { Router } from "express";
import type { Db } from "mongodb";

import { authenticate } from "../../middleware/auth.middleware.ts";
import { listActiveDepartmentNames } from "../department/department.service.ts";
import { buildAccountContext } from "./chat.context.ts";
import {
  buildDepartmentInstruction,
  buildDoctorRecommendation,
  extractDepartmentMarker,
  type DoctorRecommendation,
} from "./chat.recommendations.ts";
import { findFaqMatch } from "./faqs.ts";
import { ai, geminiModel } from "./gemini.ts";

export const chatRouter = Router();

// The assistant is part of the signed-in dashboard. Session identity is used
// for scoped booking/payment lookups and is never read from the request body.

const getDb = (req: Request): Db | null => {
  const db = (req.app.locals as { db?: unknown }).db;
  if (
    !db ||
    typeof (db as { collection?: unknown }).collection !== "function"
  ) {
    return null;
  }
  return db as Db;
};

// Send chat text to the assistant and return its reply.
chatRouter.post("/", authenticate, async (req, res) => {
  const message =
    typeof req.body?.message === "string" ? req.body.message.trim() : "";

  if (!message) {
    res.status(400).send({ message: "Chat text is required." });
    return;
  }

  // When the question matches our FAQ knowledge base, Gemini answers from
  // the stored FAQ answer instead of relying on general knowledge.
  const faq = findFaqMatch(message);

  // Signed-in users can also ask about their own appointments and payments.
  // The lookup is scoped by the verified JWT role, never by request body data.
  let accountContext: string | null = null;
  const db = getDb(req);
  if (db && req.user) {
    try {
      accountContext = await buildAccountContext(db, req.user, message);
    } catch (error) {
      // Account data is optional context; a lookup failure must not break chat.
      console.error("Account context lookup failed:", error);
    }
  }

  const sections: string[] = [];
  if (faq) {
    sections.push(
      "The user's question matches an FAQ from the DocSphere knowledge base.",
      `FAQ question: ${faq.question}`,
      `FAQ answer: ${faq.answer}`,
    );
  }
  if (accountContext) {
    sections.push(
      "Account data for the signed-in user. Share only what answers the question:",
      accountContext,
    );
  }

  // General health questions also get symptom-to-specialist recommendations.
  // FAQ and account questions skip this so their answers stay focused.
  const recommendDoctors = db !== null && !faq && !accountContext;
  let departmentNames: string[] = [];
  if (recommendDoctors && db) {
    try {
      departmentNames = await listActiveDepartmentNames(db);
    } catch (error) {
      console.error("Department lookup failed:", error);
    }
  }

  const instructionParts: string[] = [];
  if (faq || accountContext) {
    instructionParts.push(
      "Answer the user briefly from the FAQ answer and account data when they apply, and do not invent details beyond them.",
    );
  }
  if (accountContext) {
    instructionParts.push(
      "Mention a transaction ID when the account data includes one and the user asked about a booking or payment.",
      "For admin or operator roles, describe the latest payment as platform-wide, not as their own.",
    );
  }
  if (departmentNames.length > 0) {
    instructionParts.push(buildDepartmentInstruction(departmentNames));
  }

  const input =
    sections.length > 0 || instructionParts.length > 0
      ? [
          "You are the DocSphere health assistant.",
          ...sections,
          `User question: ${message}`,
          ...instructionParts,
        ].join("\n\n")
      : message;

  console.log(faq ? `FAQ match: ${faq.id}` : "No FAQ match");

  const interactions = await ai.interactions.create({
    model: geminiModel,
    input,
  });

  console.log(interactions.output_text);

  let reply = interactions.output_text ?? "";
  let recommendation: DoctorRecommendation | null = null;

  if (departmentNames.length > 0 && db) {
    try {
      const result = await buildDoctorRecommendation(
        db,
        message,
        reply,
        departmentNames,
      );
      reply = result.message;
      recommendation = result.recommendation;
    } catch (error) {
      // Never leak the internal marker and never fail the chat over a lookup.
      console.error("Doctor recommendation lookup failed:", error);
      reply = extractDepartmentMarker(reply).message;
    }
  }

  const payload: {
    message: string;
    recommendation?: DoctorRecommendation;
  } = { message: reply };
  if (recommendation) payload.recommendation = recommendation;

  res.send(payload);
});

// Development demos kept from the original chat scaffold.
chatRouter.get("/general", async (req, res) => {
  const interactions = await ai.interactions.create({
    model: geminiModel,
    input: "explain in one line: how tomato becomes red",
  });

  res.send({
    message: interactions.output_text,
  });
});

chatRouter.get("/stream", async (req, res) => {
  res.setHeader("Content-Type", "text/plain");

  const stream = await ai.interactions.create({
    model: geminiModel,
    input: "explain in one line: potato fries good for health or not",
    stream: true,
  });

  for await (const event of stream) {
    console.log(event);
  }

  res.end();
});
