import { getImgbbApiKey } from "../../config/env.js";
import { isTrustedImgbbImageUrl } from "../../utils/image-url.js";

const IMGBB_UPLOAD_URL = "https://api.imgbb.com/1/upload";
const IMGBB_REQUEST_TIMEOUT_MS = 15_000;

export class ImgbbUploadError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = "ImgbbUploadError";
    this.statusCode = statusCode;
  }
}

type ImgbbApiResponse = {
  success?: unknown;
  data?: {
    url?: unknown;
  };
  error?: {
    message?: unknown;
  };
};

/**
 * Uploads image bytes to ImgBB from the server. The API key is read from the
 * server environment and is never sent to (or readable by) the client.
 */
export const uploadImageToImgbb = async (image: Buffer): Promise<string> => {
  const apiKey = getImgbbApiKey();
  if (!apiKey) {
    console.error("ImgBB upload failed: IMGBB_API_KEY is not configured.");
    throw new ImgbbUploadError("Image upload service is unavailable.", 500);
  }

  const body = new URLSearchParams();
  body.set("image", image.toString("base64"));

  let response: Response;
  try {
    response = await fetch(
      `${IMGBB_UPLOAD_URL}?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(IMGBB_REQUEST_TIMEOUT_MS),
      },
    );
  } catch (error) {
    const name =
      error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new ImgbbUploadError(
        "The image upload service timed out. Please try again.",
        504,
      );
    }
    throw new ImgbbUploadError(
      "Could not reach the image upload service.",
      502,
    );
  }

  let payload: ImgbbApiResponse | null = null;
  try {
    payload = (await response.json()) as ImgbbApiResponse;
  } catch {
    payload = null;
  }

  if (!response.ok || payload?.success !== true) {
    const upstreamMessage = payload?.error?.message;
    console.error(
      "ImgBB rejected the upload:",
      response.status,
      typeof upstreamMessage === "string" ? upstreamMessage : "",
    );
    throw new ImgbbUploadError(
      "The image upload service rejected the image. Please try another image.",
      502,
    );
  }

  const url = payload.data?.url;
  if (typeof url !== "string" || !isTrustedImgbbImageUrl(url)) {
    console.error("ImgBB returned an unexpected image URL.");
    throw new ImgbbUploadError(
      "The image upload service returned an invalid response.",
      502,
    );
  }

  return url;
};
