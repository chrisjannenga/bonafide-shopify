import { renderToBuffer } from "@react-pdf/renderer";
import React from "react";
import { google } from "googleapis";
import prisma from "../db.server";
import { encrypt, decrypt } from "./crypto.server";
import { InvoicePDF } from "../components/InvoicePDF";

const CLIENT_ID = () => process.env.GOOGLE_CLIENT_ID!;
const CLIENT_SECRET = () => process.env.GOOGLE_CLIENT_SECRET!;
const REDIRECT_URI = () => process.env.GOOGLE_REDIRECT_URI!;

export async function getValidOAuth2Client(accountId: string) {
  const account = await prisma.staffGmailAccount.findUnique({ where: { id: accountId } });
  if (!account) throw new Error("Gmail account not found");

  const oauth2Client = new google.auth.OAuth2(CLIENT_ID(), CLIENT_SECRET(), REDIRECT_URI());
  const accessToken = decrypt(account.accessToken);
  const refreshToken = decrypt(account.refreshToken);
  oauth2Client.setCredentials({ access_token: accessToken, refresh_token: refreshToken });

  const fiveMinFromNow = new Date(Date.now() + 5 * 60 * 1000);
  if (!account.expiresAt || account.expiresAt < fiveMinFromNow) {
    const { credentials } = await oauth2Client.refreshAccessToken();
    await prisma.staffGmailAccount.update({
      where: { id: accountId },
      data: {
        accessToken: encrypt(credentials.access_token!),
        expiresAt: credentials.expiry_date ? new Date(credentials.expiry_date) : null,
      },
    });
    oauth2Client.setCredentials(credentials);
  }

  return { oauth2Client, account };
}

export function buildRawEmail(opts: {
  fromName: string;
  fromEmail: string;
  toEmail: string;
  subject: string;
  htmlBody: string;
  pdfBuffer: Buffer;
  invoiceNumber: string;
}): string {
  const boundary = `bonafide_boundary_${Date.now()}`;
  const pdfBase64 = opts.pdfBuffer.toString("base64");
  const filename = `invoice-${opts.invoiceNumber}.pdf`;

  const lines = [
    `From: ${opts.fromName} <${opts.fromEmail}>`,
    `To: ${opts.toEmail}`,
    `Subject: ${opts.subject}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset=UTF-8`,
    ``,
    opts.htmlBody,
    ``,
    `--${boundary}`,
    `Content-Type: application/pdf; name="${filename}"`,
    `Content-Transfer-Encoding: base64`,
    `Content-Disposition: attachment; filename="${filename}"`,
    ``,
    pdfBase64,
    ``,
    `--${boundary}--`,
  ];
  return Buffer.from(lines.join("\r\n")).toString("base64url");
}

export function buildHtmlBody(opts: {
  customerName: string;
  invoiceNumber: string;
  businessName: string;
  total: string;
  customMessage: string;
}): string {
  const totalFmt = `$${parseFloat(opts.total).toFixed(2)}`;
  return `
<!DOCTYPE html>
<html>
<body style="font-family:Arial,sans-serif;color:#1a1a1a;max-width:600px;margin:0 auto;padding:20px">
  <p>Hi ${opts.customerName || "there"},</p>
  ${opts.customMessage ? `<p>${opts.customMessage.replace(/\n/g, "<br>")}</p>` : ""}
  <p>Please find attached your invoice <strong>${opts.invoiceNumber}</strong> for <strong>${totalFmt}</strong>.</p>
  <p>Let us know if you have any questions.</p>
  <br>
  <p>Best,<br>${opts.businessName}</p>
</body>
</html>`.trim();
}

export async function sendInvoiceEmail(
  orderId: string,
  gmailAccountId: string,
  customMessage: string,
  shop: string
): Promise<void> {
  const [order, settings] = await Promise.all([
    prisma.weightOrder.findUnique({
      where: { id: orderId },
      include: { customer: true, lineItems: { orderBy: { createdAt: "asc" } } },
    }),
    prisma.invoiceSettings.findUnique({ where: { shop } }),
  ]);

  if (!order) throw new Error("Order not found");
  if (!order.customer?.email) throw new Error("This order has no customer email address.");

  const orderData = {
    invoiceNumber: order.invoiceNumber,
    createdAt: order.createdAt.toISOString(),
    notes: order.notes,
    subtotal: order.subtotal.toString(),
    taxRate: order.taxRate.toString(),
    taxAmount: order.taxAmount.toString(),
    total: order.total.toString(),
    lineItems: order.lineItems.map((li) => ({
      productName: li.productName,
      variantName: li.variantName,
      weight: li.weight.toString(),
      weightUnit: li.weightUnit,
      pricePerUnit: li.pricePerUnit.toString(),
      total: li.total.toString(),
    })),
    customer: { name: order.customer.name, email: order.customer.email, phone: order.customer.phone ?? null },
  };

  const settingsData = {
    businessName: settings?.businessName ?? "",
    businessAddress: settings?.businessAddress ?? "",
    businessPhone: settings?.businessPhone ?? "",
    businessWebsite: settings?.businessWebsite ?? "",
    logoUrl: settings?.logoUrl ?? "",
    accentColor: settings?.accentColor ?? "#1a1a2e",
    defaultPaymentTerms: settings?.defaultPaymentTerms ?? "Due on receipt",
    footerNote: settings?.footerNote ?? "",
    showTax: settings?.showTax ?? true,
    showWeightUnit: settings?.showWeightUnit ?? true,
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfBuffer = await renderToBuffer(
    React.createElement(InvoicePDF, { order: orderData, settings: settingsData }) as any
  );

  const { oauth2Client, account } = await getValidOAuth2Client(gmailAccountId);
  const fromEmail = account.email;
  const fromName = account.displayName ?? account.email;

  const invoiceNumber = order.invoiceNumber ?? order.id.slice(-6).toUpperCase();
  const subject = `Invoice ${invoiceNumber}${settingsData.businessName ? ` from ${settingsData.businessName}` : ""}`;

  const htmlBody = buildHtmlBody({
    customerName: order.customer.name,
    invoiceNumber,
    businessName: settingsData.businessName,
    total: order.total.toString(),
    customMessage,
  });

  const raw = buildRawEmail({
    fromName,
    fromEmail,
    toEmail: order.customer.email,
    subject,
    htmlBody,
    pdfBuffer,
    invoiceNumber,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gmail = google.gmail({ version: "v1", auth: oauth2Client as any });
  await gmail.users.messages.send({ userId: "me", requestBody: { raw } });

  await prisma.weightOrder.update({
    where: { id: orderId },
    data: {
      status: "INVOICE_SENT",
      invoiceSentAt: new Date(),
      invoiceSentByEmail: fromEmail,
    },
  });
}
