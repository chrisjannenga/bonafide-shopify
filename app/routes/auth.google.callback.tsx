import type { LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";
import { google } from "googleapis";
import prisma from "../db.server";
import { encrypt } from "../utils/crypto.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const stateRaw = url.searchParams.get("state");
  const errorParam = url.searchParams.get("error");

  if (errorParam || !code) {
    return redirect("/app/settings?error=gmail_auth_denied");
  }

  const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
  const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
  const REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI;

  if (!CLIENT_ID || !CLIENT_SECRET || !REDIRECT_URI) {
    return redirect("/app/settings?error=gmail_not_configured");
  }

  try {
    const oauth2Client = new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET, REDIRECT_URI);
    const { tokens } = await oauth2Client.getToken(code);

    if (!tokens.access_token || !tokens.refresh_token) {
      return redirect("/app/settings?error=gmail_missing_tokens");
    }

    oauth2Client.setCredentials(tokens);

    // Fetch the user's Gmail address and display name
    const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
    const { data: userInfo } = await oauth2.userinfo.get();

    if (!userInfo.email) {
      return redirect("/app/settings?error=gmail_no_email");
    }

    // Store encrypted tokens in DB (upsert so reconnecting updates tokens)
    await prisma.staffGmailAccount.upsert({
      where: { email: userInfo.email },
      create: {
        email: userInfo.email,
        displayName: userInfo.name ?? null,
        accessToken: encrypt(tokens.access_token),
        refreshToken: encrypt(tokens.refresh_token),
        expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      },
      update: {
        displayName: userInfo.name ?? null,
        accessToken: encrypt(tokens.access_token),
        refreshToken: encrypt(tokens.refresh_token),
        expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      },
    });

    return redirect("/app/settings?success=gmail_connected");
  } catch (err) {
    console.error("Gmail OAuth callback error:", err);
    return redirect("/app/settings?error=gmail_auth_failed");
  }
};
