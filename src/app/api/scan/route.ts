import { NextRequest, NextResponse } from "next/server";
import { ai } from "@/src/lib/gemini";
import type { DietaryAnalysis, FoodItem } from "@/src/types/food";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function isValidItem(value: unknown): value is FoodItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.name === "string" &&
    item.name.trim().length > 0 &&
    ["estimatedWeightGrams", "calories", "proteinGrams", "carbsGrams", "fatGrams"]
      .every((key) => typeof item[key] === "number" && Number.isFinite(item[key]) && (item[key] as number) >= 0)
  );
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && !!item.trim()).map((item) => item.trim())
    : [];
}

function normalizeAnalysis(raw: unknown): DietaryAnalysis {
  if (!raw || typeof raw !== "object") throw new Error("Gemini returned an invalid response.");
  const data = raw as Record<string, unknown>;
  if (!Array.isArray(data.itemsDetected) || data.itemsDetected.length === 0) {
    throw new Error("No food could be identified. Try a clearer, closer photo.");
  }
  if (!data.itemsDetected.every(isValidItem)) throw new Error("Gemini returned incomplete nutrition data.");

  const items = data.itemsDetected as FoodItem[];
  const sum = (key: keyof FoodItem) => items.reduce((total, item) => total + (item[key] as number), 0);

  // Recalculate totals from the item breakdown to prevent contradictory values.
  return {
    totalCalories: Math.round(sum("calories")),
    totalProtein: Math.round(sum("proteinGrams") * 10) / 10,
    totalCarbs: Math.round(sum("carbsGrams") * 10) / 10,
    totalFat: Math.round(sum("fatGrams") * 10) / 10,
    itemsDetected: items,
    allergens: stringArray(data.allergens),
    dietaryFlags: stringArray(data.dietaryFlags),
    healthInsight: typeof data.healthInsight === "string" && data.healthInsight.trim()
      ? data.healthInsight.trim()
      : "Nutrition values are visual estimates. Check ingredients and portion sizes for a more reliable assessment.",
  };
}

export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY?.trim()) {
      console.error("MunchVision: GEMINI_API_KEY is not configured.");
      return jsonError("Food scanning is not configured. Add GEMINI_API_KEY to Vercel and redeploy.", 503);
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return jsonError("Invalid request body. Please select the food image again.", 400);
    }

    const image = (body as { image?: unknown } | null)?.image;
    if (typeof image !== "string" || !image.trim()) {
      return jsonError("No food image was received. Please upload or capture an image.", 400);
    }

    const match = image.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([\s\S]+)$/i);
    if (!match) return jsonError("Unsupported image format. Please use a JPEG, PNG, or WebP image.", 415);

    const mimeType = match[1].toLowerCase();
    const base64Data = match[2].replace(/\s/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64Data)) {
      return jsonError("The image data is invalid. Please upload it again.", 400);
    }

    const imageBytes = Buffer.from(base64Data, "base64");
    if (!imageBytes.length || imageBytes.length > MAX_IMAGE_BYTES) {
      return jsonError("This image is empty or too large. Please choose an image under 8 MB.", 413);
    }

    const prompt = [
      "You are MunchVision, a careful food-image nutrition assistant.",
      "Analyze only what is visually supported. Never invent hidden ingredients, cooking oils, sauces, or allergens.",
      "",
      "1. Identify every distinct visible food or drink. Use a cautious generic name when uncertain.",
      "2. Estimate edible portion weights in grams using visible plate or bowl dimensions and food volume. Avoid false precision.",
      "3. Estimate calories and macros for each item using typical food-composition values for the identified food, portion, and visible preparation. Do not assume an exact recipe.",
      "4. Keep calories broadly compatible with macros (approximately 4 kcal/g protein, 4 kcal/g carbohydrate, 9 kcal/g fat).",
      "5. List allergens only when visually identifiable or strongly implied. Never claim an image can rule out hidden ingredients or cross-contamination. Use 'possible ...' when uncertain.",
      "6. Add dietary flags only when supported by visible ingredients.",
      "7. If this is not a food image, return an empty itemsDetected array and explain that no food was identified.",
      "",
      "Return JSON only with this structure:",
      "{ \"totalCalories\": number, \"totalProtein\": number, \"totalCarbs\": number, \"totalFat\": number,",
      "  \"itemsDetected\": [{ \"name\": string, \"estimatedWeightGrams\": number, \"calories\": number, \"proteinGrams\": number, \"carbsGrams\": number, \"fatGrams\": number }],",
      "  \"allergens\": string[], \"dietaryFlags\": string[], \"healthInsight\": string }",
      "All nutrition values must be numbers, never strings. Do not return markdown fences.",
      "In healthInsight, briefly remind the user that calories and ingredients are estimates from the visible image and may miss hidden oils, sauces, or allergens."
].join("\n");

    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: [{ inlineData: { mimeType, data: base64Data } }, prompt],
      config: {
        responseMimeType: "application/json",
        thinkingConfig: { thinkingLevel: "HIGH" },
      },
    });

    const responseText = response.text?.trim();
    if (!responseText) {
      console.error("MunchVision: Gemini returned an empty response.");
      return jsonError("The food scanner returned an empty result. Please try another photo.", 502);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(responseText);
    } catch (error) {
      console.error("MunchVision: Gemini returned invalid JSON.", error);
      return jsonError("The food analysis could not be read. Please try scanning again.", 502);
    }

    return NextResponse.json(normalizeAnalysis(parsed));
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("MunchVision Scanner Error:", detail);

    if (/api key|unauthorized|permission denied|forbidden/i.test(detail)) {
      return jsonError("Gemini could not authenticate. Check that GEMINI_API_KEY is valid in Vercel.", 502);
    }
    if (/No food could be identified/i.test(detail)) {
      return jsonError(detail, 422);
    }
    if (/quota|rate.?limit|resource.?exhausted/i.test(detail)) {
      return jsonError("The Gemini API quota has been reached. Please try again later.", 429);
    }
    if (/not found|model/i.test(detail)) {
      return jsonError("The Gemini model is unavailable for this API key. Check API access.", 502);
    }
    return jsonError("Food scanning failed. Please retry with a clear, well-lit photo.", 500);
  }
}
