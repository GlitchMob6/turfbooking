import { NextResponse } from "next/server";

/**
 * Standalone Mobile OTP login has been removed.
 * Players sign in with Google via POST /api/auth/google and verify their mobile
 * number via POST /api/auth/otp/request + POST /api/auth/phone/link.
 */
export async function POST() {
  return NextResponse.json(
    {
      error:
        "Mobile number login has been removed. Sign in with Google, then verify your mobile number to book a spot.",
      code: "OTP_LOGIN_DISABLED",
    },
    { status: 410 }
  );
}
