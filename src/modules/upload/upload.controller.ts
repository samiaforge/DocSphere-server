import type { Request, Response } from "express";
import { ImgbbUploadError, uploadImageToImgbb } from "./imgbb.service.js";

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

/**
 * Sniffs the image type from the bytes instead of trusting the request's
 * Content-Type header.
 */
const detectImageMime = (buffer: Buffer): string | null => {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return "image/png";
  }
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (buffer.length >= 6) {
    const header = buffer.subarray(0, 6).toString("ascii");
    if (header === "GIF87a" || header === "GIF89a") return "image/gif";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
};

export const uploadProfileImage = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const image = Buffer.isBuffer(req.body) ? req.body : null;

    if (!image || image.length === 0) {
      res.status(400).json({
        success: false,
        message: "No image file was provided.",
      });
      return;
    }

    if (!detectImageMime(image)) {
      res.status(415).json({
        success: false,
        message: "Unsupported image format. Upload a PNG, JPEG, WebP or GIF image.",
      });
      return;
    }

    const url = await uploadImageToImgbb(image);

    res.status(200).json({
      success: true,
      message: "Image uploaded successfully.",
      data: { url },
    });
  } catch (error) {
    if (error instanceof ImgbbUploadError) {
      res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
      return;
    }

    console.error("Image upload error:", error);
    res.status(500).json({
      success: false,
      message: "Image upload failed.",
    });
  }
};
