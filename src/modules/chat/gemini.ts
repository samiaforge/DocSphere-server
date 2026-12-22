import { GoogleGenAI } from "@google/genai";

import { getGeminiKey } from "../../config/env.ts";

const { gemini_api_key, gemini_model } = getGeminiKey();

if (!gemini_api_key) {
  throw new Error("GEMINI_API_KEY is not configured.");
}

if (!gemini_model) {
  throw new Error("GEMINI_AI_MODEL is not configured.");
}

export const ai = new GoogleGenAI({ apiKey: gemini_api_key });
export const geminiModel = gemini_model;
