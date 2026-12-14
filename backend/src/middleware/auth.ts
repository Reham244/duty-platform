import type { NextFunction, Request, Response } from "express";
import { getAuthUser } from "../modules/employees/employees.repo.js";
import { unauthorized } from "../shared/errors.js";
import type { AuthUser } from "../shared/types.js";

// Finds the person behind a request. For now this reads the x-user-id header (the demo "view as" list).
// Real sign-in with the school portal replaces ONLY this function.
export function loadUser(req: Request, res: Response, next: NextFunction): void {
  const id = Number(req.header("x-user-id"));
  if (!Number.isInteger(id) || id <= 0) {
    next(unauthorized("Unknown user. Send the x-user-id header."));
    return;
  }
  getAuthUser(id)
    .then((user) => {
      if (!user) throw unauthorized("Unknown user. Send the x-user-id header.");
      res.locals.user = user;
      next();
    })
    .catch(next);
}

export const currentUser = (res: Response): AuthUser => res.locals.user as AuthUser;
