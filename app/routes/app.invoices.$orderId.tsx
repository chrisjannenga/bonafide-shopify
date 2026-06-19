import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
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
import { getValidOAuth2Client, sendInvoiceEmail } from "../utils/send-invoice.server";
import type { OrderStatus } from "@prisma/client";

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

  // Validate token before sending
  try {
    await getValidOAuth2Client(fromAccountId);
  } catch (err: any) {
    if (err?.message?.includes("invalid_grant") || err?.message?.includes("Token has been expired")) {
      return json({ error: "gmail_reauth_required" }, { status: 400 });
    }
    return json({ error: `Gmail auth error: ${err?.message ?? "Unknown error"}` }, { status: 400 });
  }

  try {
    await sendInvoiceEmail(orderId!, fromAccountId, customMessage, session.shop);
  } catch (err: any) {
    if (err?.message?.includes("invalid_grant") || err?.message?.includes("Token has been expired")) {
      return json({ error: "gmail_reauth_required" }, { status: 400 });
    }
    if (err?.message === "Order not found" || err?.message === "This order has no customer email address.") {
      return json({ error: err.message }, { status: 400 });
    }
    console.error("Send invoice error:", err);
    return json({ error: `Failed to send invoice: ${err?.message ?? "Unknown error"}` }, { status: 500 });
  }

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
