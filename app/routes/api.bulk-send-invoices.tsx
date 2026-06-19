import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { sendInvoiceEmail } from "../utils/send-invoice.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const { orderIds, gmailAccountId, customMessage = "" } = await request.json() as {
    orderIds: string[];
    gmailAccountId: string;
    customMessage?: string;
  };

  if (!Array.isArray(orderIds) || !gmailAccountId) {
    return json({ error: "Invalid request body" }, { status: 400 });
  }

  const results: { orderId: string; success: boolean; error?: string }[] = [];

  for (const orderId of orderIds) {
    try {
      await sendInvoiceEmail(orderId, gmailAccountId, customMessage, session.shop);
      results.push({ orderId, success: true });
    } catch (err: any) {
      results.push({ orderId, success: false, error: err?.message ?? "Unknown error" });
    }
  }

  return json({ results });
};
