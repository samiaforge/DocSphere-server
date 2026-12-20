import type { AuthenticatedUser } from "./auth.js";

declare global {
  namespace Express {
    interface Request {
      /**
       * Set only by the `authenticate` middleware after a Bearer JWT has been
       * cryptographically verified. Never populate this from request body or
       * query parameters.
       */
      user?: AuthenticatedUser;
    }
  }
}

export {};
