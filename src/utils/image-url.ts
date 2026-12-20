const TRUSTED_IMGBB_HOSTS = new Set(["i.ibb.co"]);

/**
 * ImgBB serves uploaded images from `https://i.ibb.co/<id>/<filename>`.
 * Only that host is trusted so a stored profile image can never point at an
 * arbitrary external origin.
 */
export const isTrustedImgbbImageUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      TRUSTED_IMGBB_HOSTS.has(url.hostname) &&
      !url.username &&
      !url.password &&
      url.port === "" &&
      url.pathname.length > 1
    );
  } catch {
    return false;
  }
};

/** Root-relative public asset path only (e.g. /doctors/jane-doe.jpg). */
export const isSafePublicImagePath = (value: string): boolean => {
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  if (value.includes("\\") || value.includes("://") || value.includes("\0")) {
    return false;
  }
  if (value.includes("..")) return false;
  if (!/^\/[A-Za-z0-9/_\-.]+$/.test(value)) return false;
  return /\.(png|jpg|jpeg|webp|avif|gif|svg)$/i.test(value);
};

/**
 * A profile image may be a local public asset path or an image hosted by
 * ImgBB (the configured upload provider).
 */
export const isSafeProfileImageReference = (value: string): boolean =>
  isSafePublicImagePath(value) || isTrustedImgbbImageUrl(value);
