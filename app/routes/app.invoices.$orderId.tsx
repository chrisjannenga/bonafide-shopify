import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { renderToBuffer } from "@react-pdf/renderer";
import React from "react";
import { google } from "googleapis";
import { useActionData, useLoaderData, useSubmit } from "@remix-run/react";
import {
  Banner,
  BlockStack,
  Box,
  Button,
  Card,
  Divider,
  Grid,
  InlineStack,
  Page,
  Select,
  Text,
  TextField,
} from "@shopify/polaris";
import { useState, useCallback } from "react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { encrypt, decrypt } from "../utils/crypto.server";
import { InvoicePDF } from "../components/InvoicePDF";
import type { OrderStatus } from "@prisma/client";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CLIENT_ID = () => process.env.GOOGLE_CLIENT_ID!;
const CLIENT_SECRET = () => process.env.GOOGLE_CLIENT_SECRET!;
const REDIRECT_URI = () => process.env.GOOGLE_REDIRECT_URI!;

async function getValidOAuth2Client(accountId: string) {
  const account = await prisma.staffGmailAccount.findUnique({ where: { id: accountId } });
  if (!account) throw new Error("Gmail account not found");

  const oauth2Client = new google.auth.OAuth2(CLIENT_ID(), CLIENT_SECRET(), REDIRECT_URI());
  const accessToken = decrypt(account.accessToken);
  const refreshToken = decrypt(account.refreshToken);
  oauth2Client.setCredentials({ access_token: accessToken, refresh_token: refreshToken });

  // Refresh if within 5 minutes of expiry or already expired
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

function buildRawEmail(opts: {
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

function buildHtmlBody(opts: {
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

// ─── Loader ───────────────────────────────────────────────────────────────────

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const { orderId } = params;

  const [order, settings, gmailAccounts] = await Promise.all([
    prisma.weightOrder.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        lineItems: { orderBy: { createdAt: "asc" } },
      },
    }),
    prisma.invoiceSettings.findUnique({ where: { shop: session.shop } }),
    prisma.staffGmailAccount.findMany({ orderBy: { email: "asc" } }),
  ]);

  if (!order) throw new Response("Order not found", { status: 404 });

  // Only CONFIRMED or INVOICE_SENT orders can be invoiced
  if (order.status !== "CONFIRMED" && order.status !== "INVOICE_SENT") {
    return redirect(`/app/orders/${orderId}`);
  }

  return json({
    order: {
      id: order.id,
      invoiceNumber: order.invoiceNumber,
      status: order.status as OrderStatus,
      notes: order.notes,
      subtotal: order.subtotal.toString(),
      taxRate: order.taxRate.toString(),
      taxAmount: order.taxAmount.toString(),
      total: order.total.toString(),
      invoiceSentAt: order.invoiceSentAt?.toISOString() ?? null,
      invoiceSentByEmail: order.invoiceSentByEmail,
      lineItems: order.lineItems.map((li) => ({
        productName: li.productName,
        variantName: li.variantName,
        weight: li.weight.toString(),
        weightUnit: li.weightUnit,
        pricePerUnit: li.pricePerUnit.toString(),
        total: li.total.toString(),
      })),
      customer: order.customer
        ? { name: order.customer.name, email: order.customer.email, phone: order.customer.phone ?? null }
        : null,
    },
    settings: {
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
    },
    gmailAccounts: gmailAccounts.map((a) => ({
      id: a.id,
      email: a.email,
      displayName: a.displayName,
    })),
  });
};

// ─── Action ───────────────────────────────────────────────────────────────────

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const { orderId } = params;
  const formData = await request.formData();

  const fromAccountId = formData.get("fromAccountId") as string;
  const customMessage = (formData.get("customMessage") as string) || "";

  if (!fromAccountId) {
    return json({ error: "Select a Gmail account to send from." }, { status: 400 });
  }

  const [order, settings] = await Promise.all([
    prisma.weightOrder.findUnique({
      where: { id: orderId },
      include: { customer: true, lineItems: { orderBy: { createdAt: "asc" } } },
    }),
    prisma.invoiceSettings.findUnique({ where: { shop: session.shop } }),
  ]);

  if (!order) throw new Response("Order not found", { status: 404 });
  if (!order.customer?.email) {
    return json({ error: "This order has no customer email address." }, { status: 400 });
  }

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

  // Render PDF
  let pdfBuffer: Buffer;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pdfBuffer = await renderToBuffer(
      React.createElement(InvoicePDF, { order: orderData, settings: settingsData }) as any
    );
  } catch (err) {
    console.error("PDF render error:", err);
    return json({ error: "Failed to generate PDF. Check your invoice settings." }, { status: 500 });
  }

  // Get valid OAuth2 client (auto-refreshes token if needed)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let oauth2Client: any;
  let fromEmail: string;
  let fromName: string;
  try {
    const result = await getValidOAuth2Client(fromAccountId);
    oauth2Client = result.oauth2Client;
    fromEmail = result.account.email;
    fromName = result.account.displayName ?? result.account.email;
  } catch (err: any) {
    if (err?.message?.includes("invalid_grant") || err?.message?.includes("Token has been expired")) {
      return json(
        { error: "gmail_reauth_required" },
        { status: 400 }
      );
    }
    return json({ error: `Gmail auth error: ${err?.message ?? "Unknown error"}` }, { status: 400 });
  }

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

  // Send via Gmail API
  try {
    const gmail = google.gmail({ version: "v1", auth: oauth2Client as any });
    await gmail.users.messages.send({
      userId: "me",
      requestBody: { raw },
    });
  } catch (err: any) {
    console.error("Gmail send error:", err);
    return json({ error: `Failed to send email: ${err?.message ?? "Unknown error"}` }, { status: 500 });
  }

  // Update order status
  await prisma.weightOrder.update({
    where: { id: orderId },
    data: {
      status: "INVOICE_SENT",
      invoiceSentAt: new Date(),
      invoiceSentByEmail: fromEmail,
    },
  });

  return redirect(`/app/orders/${orderId}`);
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function SendInvoicePage() {
  const { order, settings, gmailAccounts } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();

  const [fromAccountId, setFromAccountId] = useState(gmailAccounts[0]?.id ?? "");
  const [customMessage, setCustomMessage] = useState("");

  const handleSend = useCallback(() => {
    submit({ fromAccountId, customMessage }, { method: "post" });
  }, [fromAccountId, customMessage, submit]);

  const fmt = (s: string) =>
    parseFloat(s).toLocaleString("en-US", { style: "currency", currency: "USD" });

  const gmailOptions = gmailAccounts.map((a) => ({
    value: a.id,
    label: a.displayName ? `${a.displayName} (${a.email})` : a.email,
  }));

  const invoiceNum = order.invoiceNumber ?? order.id.slice(-6).toUpperCase();
  const isReauthError = actionData?.error === "gmail_reauth_required";

  return (
    <Page
      title={`Send Invoice ${invoiceNum}`}
      backAction={{ url: `/app/orders/${order.id}` }}
      subtitle={order.customer ? `To: ${order.customer.name} — ${order.customer.email}` : undefined}
    >
      <Grid>
        <Grid.Cell columnSpan={{ xs: 6, sm: 6, md: 6, lg: 8, xl: 8 }}>
          <BlockStack gap="400">
            {/* Error banners */}
            {isReauthError ? (
              <Banner tone="critical">
                <p>
                  Your Gmail connection has expired.{" "}
                  <a href="/app/settings">Reconnect your Gmail account in Settings</a> and try again.
                </p>
              </Banner>
            ) : actionData?.error ? (
              <Banner tone="critical">
                <p>{actionData.error}</p>
              </Banner>
            ) : null}

            {/* Previous send info */}
            {order.status === "INVOICE_SENT" && order.invoiceSentAt && (
              <Banner tone="success">
                <p>
                  Invoice previously sent{" "}
                  {new Date(order.invoiceSentAt).toLocaleDateString("en-US", {
                    month: "short", day: "numeric", year: "numeric",
                  })}
                  {order.invoiceSentByEmail ? ` from ${order.invoiceSentByEmail}` : ""}. You can
                  resend below.
                </p>
              </Banner>
            )}

            {/* Send form */}
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  {order.status === "INVOICE_SENT" ? "Resend Invoice" : "Send Invoice"}
                </Text>

                {gmailAccounts.length === 0 ? (
                  <Banner tone="warning">
                    <p>
                      No Gmail accounts connected.{" "}
                      <a href="/app/settings">Connect a Gmail account in Settings</a> to send invoices.
                    </p>
                  </Banner>
                ) : (
                  <BlockStack gap="300">
                    <Select
                      label="Send from"
                      options={gmailOptions}
                      value={fromAccountId}
                      onChange={setFromAccountId}
                    />
                    <TextField
                      label="Custom message (optional)"
                      value={customMessage}
                      onChange={setCustomMessage}
                      multiline={4}
                      placeholder="Add a personal note to include in the email body…"
                      autoComplete="off"
                    />
                    <InlineStack gap="300">
                      <Button variant="primary" onClick={handleSend} disabled={!fromAccountId}>
                        {order.status === "INVOICE_SENT" ? "Resend Invoice" : "Send Invoice"}
                      </Button>
                      <Button url={`/app/invoices/${order.id}/preview`} target="_blank">
                        Preview PDF
                      </Button>
                    </InlineStack>
                  </BlockStack>
                )}
              </BlockStack>
            </Card>
          </BlockStack>
        </Grid.Cell>

        {/* ── Summary sidebar ──────────────────────────────────── */}
        <Grid.Cell columnSpan={{ xs: 6, sm: 6, md: 6, lg: 4, xl: 4 }}>
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Invoice Summary</Text>

              <BlockStack gap="150">
                <InlineStack align="space-between">
                  <Text as="span" tone="subdued">Invoice #</Text>
                  <Text as="span" fontWeight="semibold">{invoiceNum}</Text>
                </InlineStack>
                <InlineStack align="space-between">
                  <Text as="span" tone="subdued">Customer</Text>
                  <Text as="span">{order.customer?.name ?? "—"}</Text>
                </InlineStack>
                <InlineStack align="space-between">
                  <Text as="span" tone="subdued">To</Text>
                  <Text as="span">{order.customer?.email ?? "—"}</Text>
                </InlineStack>
                <InlineStack align="space-between">
                  <Text as="span" tone="subdued">Line items</Text>
                  <Text as="span">{order.lineItems.length}</Text>
                </InlineStack>
              </BlockStack>

              <Divider />

              <BlockStack gap="100">
                <InlineStack align="space-between">
                  <Text as="span" tone="subdued">Subtotal</Text>
                  <Text as="span">{fmt(order.subtotal)}</Text>
                </InlineStack>
                {parseFloat(order.taxRate) > 0 && (
                  <InlineStack align="space-between">
                    <Text as="span" tone="subdued">Tax</Text>
                    <Text as="span">{fmt(order.taxAmount)}</Text>
                  </InlineStack>
                )}
                <Divider />
                <InlineStack align="space-between">
                  <Text as="span" fontWeight="bold">Total</Text>
                  <Text as="span" variant="headingMd" fontWeight="bold">
                    {fmt(order.total)}
                  </Text>
                </InlineStack>
              </BlockStack>

              <Divider />

              {/* Line items preview */}
              <BlockStack gap="100">
                {order.lineItems.map((li, i) => (
                  <InlineStack key={i} align="space-between">
                    <Text as="span" variant="bodySm">
                      {li.productName}
                      {li.variantName ? ` — ${li.variantName}` : ""}{" "}
                      <Text as="span" tone="subdued" variant="bodySm">
                        {parseFloat(li.weight).toFixed(2)} {li.weightUnit}
                      </Text>
                    </Text>
                    <Text as="span" variant="bodySm" fontWeight="semibold">
                      {fmt(li.total)}
                    </Text>
                  </InlineStack>
                ))}
              </BlockStack>

              <Box paddingBlockStart="200">
                <Button url={`/app/orders/${order.id}`} variant="plain" fullWidth>
                  ← Back to Order
                </Button>
              </Box>
            </BlockStack>
          </Card>
        </Grid.Cell>
      </Grid>
    </Page>
  );
}
