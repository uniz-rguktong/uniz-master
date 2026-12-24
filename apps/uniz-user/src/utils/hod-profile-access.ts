import { JwtPayload } from "../shared/jwt.schema";
import { UserRole } from "../shared/roles.enum";
import { resolveHodBranch } from "./hod.util";

type HodViewer = {
  role?: string;
  username?: string;
  department?: string;
};

/**
 * Same HOD department rule used after a DB profile load.
 * Cache hits must apply this before returning a stored profile.
 */
export function hodProfileViewDenied(opts: {
  user: HodViewer | undefined;
  paramsUsername?: string;
  isSelf: boolean;
  studentBranch: unknown;
}): { denied: boolean; hodBranch: string } {
  const user = opts.user;
  if (
    !user ||
    user.role !== UserRole.HOD ||
    !opts.paramsUsername ||
    opts.isSelf
  ) {
    return { denied: false, hodBranch: "" };
  }

  const hodBranch = resolveHodBranch(user as JwtPayload);
  const studentBranch = String(opts.studentBranch || "")
    .trim()
    .toUpperCase();
  return {
    denied: Boolean(hodBranch && studentBranch !== hodBranch),
    hodBranch,
  };
}
