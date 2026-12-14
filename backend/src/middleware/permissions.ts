import type { RequestHandler } from "express";
import { canAny } from "../shared/access.js";
import { forbidden } from "../shared/errors.js";
import { currentUser } from "./auth.js";

// Lets a request through when the person has at least one of the permissions.
// Routes ask for a permission, never for a role name.
export function requirePermission(...codes: string[]): RequestHandler {
  return (_req, res, next) => {
    if (!canAny(currentUser(res), ...codes)) {
      next(forbidden("You are not allowed to do this."));
      return;
    }
    next();
  };
}
