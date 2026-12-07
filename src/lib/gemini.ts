import { GoogleGenAI } from "@google/genai";

// Server-side only. Configure GEMINI_API_KEY in the Vercel project settings.
export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "missing-gemini-api-key",
});
