import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useActionData, useLoaderData, useRouteError, useSubmit } from "@remix-run/react";
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  Card,
  Divider,
  Grid,
  InlineStack,
  Page,
  Text,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import type { OrderStatus } from "@prisma/client";

// ─── GraphQL ──────────────────────────────────────────────────────────────────

const DRAFT_ORDER_COMPLETE = `
  mutation DraftOrderComplete($id: ID!) {
    draftOrderComplete(id: $id) {
      draftOrder {
        id
        order {
          id
          name
          orderNumber
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

// ─── Loader ───────────────────────────────────────────────────────────────────

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const { orderId } = params;

  const order = await prisma.weightOrder.findUnique({
    where: { id: orderId },
    include: {
      customer: true,
      lineItems: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!order) {
    throw new Response("Order not found", { status: 404 });
  }

  return json({
    order: {
      ...order,
      subtotal: order.subtotal.toString(),
      taxRate: order.taxRate.toString(),
      taxAmount: order.taxAmount.toString(),
      total: order.total.toString(),
      lineItems: order.lineItems.map((li) => ({
        ...li,
        weight: li.weight.toString(),
        pricePerUnit: li.pricePerUnit.toString(),
        total: li.total.toString(),
      })),
    },
  });
};

// ─── Action ───────────────────────────────────────────────────────────────────

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const { orderId } = params;
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  const order = await prisma.weightOrder.findUnique({ where: { id: orderId } });
  if (!order) throw new Response("Order not found", { status: 404 });

  if (intent === "confirm") {
    if (!order.shopifyDraftOrderId) {
      return json({ error: "No draft order to confirm." }, { status: 400 });
    }

    const completeResp = await admin.graphql(DRAFT_ORDER_COMPLETE, {
      variables: { id: order.shopifyDraftOrderId },
    });
    const completeData = await completeResp.json();
    const { draftOrder, userErrors } = completeData.data?.draftOrderComplete ?? {};

    if (userErrors?.length) {
      return json(
        { error: `Shopify error: ${userErrors.map((e: any) => e.message).join(", ")}` },
        { status: 400 }
      );
    }

    await prisma.weightOrder.update({
      where: { id: orderId },
      data: {
        status: "CONFIRMED",
        shopifyOrderId: draftOrder?.order?.id ?? null,
        shopifyOrderNumber: draftOrder?.order?.orderNumber
          ? String(draftOrder.order.orderNumber)
          : null,
      },
    });

    return redirect(`/app/orders/${orderId}`);
  }

  if (intent === "cancel") {
    await prisma.weightOrder.update({
      where: { id: orderId },
      data: { status: "CANCELLED" },
    });
    return redirect("/app/orders");
  }

  if (intent === "mark-paid") {
    await prisma.weightOrder.update({
      where: { id: orderId },
      data: { status: "PAID" },
    });
    return redirect(`/app/orders/${orderId}`);
  }

  return json({ error: "Unknown intent" }, { status: 400 });
};

// ─── Status helpers ───────────────────────────────────────────────────────────

const STATUS_BADGE: Record<
  OrderStatus,
  { tone: "info" | "success" | "warning" | "critical" | undefined; label: string }
> = {
  DRAFT:        { tone: "info",     label: "Draft" },
  CONFIRMED:    { tone: "warning",  label: "Confirmed" },
  INVOICE_SENT: { tone: "info",     label: "Invoice Sent" },
  PAID:         { tone: "success",  label: "Paid" },
  CANCELLED:    { tone: "critical", label: "Cancelled" },
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function OrderDetail() {
  const { order } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();

  const badge = STATUS_BADGE[order.status as OrderStatus];
  const fmt = (s: string) =>
    parseFloat(s).toLocaleString("en-US", { style: "currency", currency: "USD" });

  const handleConfirm = () => submit({ intent: "confirm" }, { method: "post" });
  const handleCancel = () => submit({ intent: "cancel" }, { method: "post" });
  const handleMarkPaid = () => submit({ intent: "mark-paid" }, { method: "post" });

  return (
    <Page
      title={`Order ${order.invoiceNumber ?? order.id.slice(-6).toUpperCase()}`}
      backAction={{ url: "/app/orders" }}
      titleMetadata={<Badge tone={badge.tone}>{badge.label}</Badge>}
    >
      <Grid>
        {/* ── Main column ──────────────────────────────────────── */}
        <Grid.Cell columnSpan={{ xs: 6, sm: 6, md: 6, lg: 8, xl: 8 }}>
          <BlockStack gap="400">
            {actionData?.error && (
              <Banner tone="critical">
                <p>{actionData.error}</p>
              </Banner>
            )}

            {/* Customer */}
            <Card>
              <BlockStack gap="200">
                <Text as="h2" variant="headingMd">Customer</Text>
                {order.customer ? (
                  <BlockStack gap="100">
                    <Text as="p" variant="bodyMd" fontWeight="semibold">
                      {order.customer.name}
                    </Text>
                    <Text as="p" variant="bodySm" tone="subdued">
                      {order.customer.email}
                    </Text>
                    {order.customer.phone && (
                      <Text as="p" variant="bodySm" tone="subdued">
                        {order.customer.phone}
                      </Text>
                    )}
                  </BlockStack>
                ) : (
                  <Text as="p" tone="subdued">No customer attached</Text>
                )}
              </BlockStack>
            </Card>

            {/* Line Items */}
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">Line Items</Text>
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <thead>
                      <tr style={{ borderBottom: "1px solid #e1e3e5" }}>
                        <th style={thStyle}>Product</th>
                        <th style={{ ...thStyle, textAlign: "right" }}>Weight</th>
                        <th style={{ ...thStyle, textAlign: "right" }}>Unit</th>
                        <th style={{ ...thStyle, textAlign: "right" }}>Price / Unit</th>
                        <th style={{ ...thStyle, textAlign: "right" }}>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {order.lineItems.map((li) => (
                        <tr key={li.id} style={{ borderBottom: "1px solid #f1f2f3" }}>
                          <td style={tdStyle}>
                            <Text as="span" variant="bodyMd">
                              {li.productName}
                            </Text>
                            {li.variantName && (
                              <Text as="span" variant="bodySm" tone="subdued">
                                {" "}— {li.variantName}
                              </Text>
                            )}
                          </td>
                          <td style={{ ...tdStyle, textAlign: "right" }}>
                            {parseFloat(li.weight).toFixed(2)}
                          </td>
                          <td style={{ ...tdStyle, textAlign: "right" }}>
                            {li.weightUnit}
                          </td>
                          <td style={{ ...tdStyle, textAlign: "right" }}>
                            {fmt(li.pricePerUnit)}/{li.weightUnit.toLowerCase()}
                          </td>
                          <td style={{ ...tdStyle, textAlign: "right", fontWeight: 600 }}>
                            {fmt(li.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Totals */}
                <Box paddingBlockStart="200">
                  <BlockStack gap="100" inlineAlign="end">
                    <InlineStack gap="600">
                      <Text as="span" tone="subdued">Subtotal</Text>
                      <Text as="span">{fmt(order.subtotal)}</Text>
                    </InlineStack>
                    {parseFloat(order.taxRate) > 0 && (
                      <InlineStack gap="600">
                        <Text as="span" tone="subdued">
                          Tax ({order.taxRate}%)
                        </Text>
                        <Text as="span">{fmt(order.taxAmount)}</Text>
                      </InlineStack>
                    )}
                    <Divider />
                    <InlineStack gap="600">
                      <Text as="span" fontWeight="bold">Total</Text>
                      <Text as="span" variant="headingMd" fontWeight="bold">
                        {fmt(order.total)}
                      </Text>
                    </InlineStack>
                  </BlockStack>
                </Box>
              </BlockStack>
            </Card>

            {/* Notes */}
            {order.notes && (
              <Card>
                <BlockStack gap="200">
                  <Text as="h2" variant="headingMd">Notes</Text>
                  <Text as="p">{order.notes}</Text>
                </BlockStack>
              </Card>
            )}
          </BlockStack>
        </Grid.Cell>

        {/* ── Actions column ───────────────────────────────────── */}
        <Grid.Cell columnSpan={{ xs: 6, sm: 6, md: 6, lg: 4, xl: 4 }}>
          <BlockStack gap="400">
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">Order Info</Text>
                <BlockStack gap="100">
                  <InlineStack align="space-between">
                    <Text as="span" tone="subdued">Invoice #</Text>
                    <Text as="span" fontWeight="semibold">
                      {order.invoiceNumber ?? "—"}
                    </Text>
                  </InlineStack>
                  <InlineStack align="space-between">
                    <Text as="span" tone="subdued">Status</Text>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                  </InlineStack>
                  <InlineStack align="space-between">
                    <Text as="span" tone="subdued">Created</Text>
                    <Text as="span">
                      {new Date(order.createdAt).toLocaleDateString("en-US", {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })}
                    </Text>
                  </InlineStack>
                  {order.shopifyOrderNumber && (
                    <InlineStack align="space-between">
                      <Text as="span" tone="subdued">Shopify Order</Text>
                      <Text as="span">#{order.shopifyOrderNumber}</Text>
                    </InlineStack>
                  )}
                </BlockStack>
              </BlockStack>
            </Card>

            {/* Contextual action buttons */}
            <Card>
              <BlockStack gap="200">
                {order.status === "DRAFT" && (
                  <>
                    <Button
                      variant="primary"
                      onClick={handleConfirm}
                      fullWidth
                    >
                      Confirm Order
                    </Button>
                    <Button
                      url={`/app/orders/${order.id}/edit`}
                      fullWidth
                    >
                      Edit Order
                    </Button>
                    <Button
                      tone="critical"
                      variant="plain"
                      onClick={handleCancel}
                      fullWidth
                    >
                      Cancel Order
                    </Button>
                  </>
                )}

                {order.status === "CONFIRMED" && (
                  <>
                    <Button
                      variant="primary"
                      url={`/app/invoices/${order.id}`}
                      fullWidth
                    >
                      Send Invoice
                    </Button>
                    <Button
                      url={`/app/invoices/${order.id}/preview`}
                      fullWidth
                    >
                      Preview Invoice PDF
                    </Button>
                  </>
                )}

                {order.status === "INVOICE_SENT" && (
                  <BlockStack gap="200">
                    <Banner tone="success">
                      <p>
                        Invoice sent{" "}
                        {order.invoiceSentAt
                          ? `on ${new Date(order.invoiceSentAt).toLocaleDateString()}`
                          : ""}
                        {order.invoiceSentByEmail
                          ? ` from ${order.invoiceSentByEmail}`
                          : ""}
                      </p>
                    </Banner>
                    <Button
                      variant="primary"
                      onClick={handleMarkPaid}
                      fullWidth
                    >
                      Mark as Paid
                    </Button>
                    <Button url={`/app/invoices/${order.id}`} fullWidth>
                      Resend Invoice
                    </Button>
                  </BlockStack>
                )}

                {order.status === "PAID" && (
                  <Banner tone="success">
                    <p>This order has been paid.</p>
                  </Banner>
                )}

                {order.status === "CANCELLED" && (
                  <Banner tone="critical">
                    <p>This order has been cancelled.</p>
                  </Banner>
                )}
              </BlockStack>
            </Card>
          </BlockStack>
        </Grid.Cell>
      </Grid>
    </Page>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const thStyle: React.CSSProperties = {
  textAlign: "left",
  padding: "8px 12px",
  fontSize: "12px",
  fontWeight: 600,
  color: "#6d7175",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
};

const tdStyle: React.CSSProperties = {
  padding: "10px 12px",
  verticalAlign: "middle",
};

export function ErrorBoundary() {
  const error = useRouteError();
  return (
    <div style={{ padding: "20px" }}>
      <h2>Something went wrong loading this order.</h2>
      <pre style={{ fontSize: "12px", color: "#bf0711" }}>{String(error)}</pre>
      <a href="/app/orders">Back to orders</a>
    </div>
  );
}
