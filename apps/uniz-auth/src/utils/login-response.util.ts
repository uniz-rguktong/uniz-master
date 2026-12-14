/**
 * Shared response shape for password and passkey sign-in. The portal stores
 * `student_token` for students and `admin_token` for every staff role.
 */
export function loginResponsePayload(input: {
  token: string;
  role: string;
  username: string;
  mustChangePassword: boolean;
  isStudent: boolean;
}): Record<string, unknown> {
  const response: Record<string, unknown> = {
    success: true,
    token: input.token,
    role: input.role,
    username: input.username,
    mustChangePassword: input.mustChangePassword,
  };
  if (input.isStudent) {
    response.student_token = input.token;
  } else {
    response.admin_token = input.token;
  }
  return response;
}
