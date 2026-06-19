import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useActionData, useLoaderData, useSubmit } from "@remix-run/react";
import {
  Banner,
  BlockStack,
  Button,
  Card,
  Divider,
  FormLayout,
  Grid,
  InlineStack,
  Page,
  Select,
  Text,
  TextField,
} from "@shopify/polaris";
import { DeleteIcon } from "@shopify/polaris-icons";
import { useCallback, useState } from "react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

// ─── Types ────────────────────────────────────────────────────────────────────

interface LineItemDraft {
  clientId: string;
  productShopifyId: string;
  variantShopifyId: string;
  productName: string;
  variantName: string | null;
  weight: string;
  unit: "LB" | "OZ" | "KG" | "G";
  pricePerUnit: string;
  total: number;
}

// ─── GraphQL ──────────────────────────────────────────────────────────────────

const DRAFT_ORDER_UPDATE = `
  mutation DraftOrderUpdate($id: ID!, $input: DraftOrderInput!) {
    draftOrderUpdate(id: $id, input: $input) {
      draftOrder { id }
      userErrors { field message }
    }
  }
`;

// ─── Loader ───────────────────────────────────────────────────────────────────

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const { orderId } = params;

  const [order, configuredProducts] = await Promise.all([
    prisma.weightOrder.findUnique({
      where: { id: orderId },
      include: { customer: true, lineItems: { orderBy: { createdAt: "asc" } } },
    }),
    prisma.productPriceConfig.findMany({
      where: { active: true },
      orderBy: { productName: "asc" },
    }),
  ]);

  if (!order) throw new Response("Order not found", { status: 404 });
  if (order.status !== "DRAFT") return redirect(`/app/orders/${orderId}`);

  return json({
    order: {
      id: order.id,
      invoiceNumber: order.invoiceNumber,
      shopifyDraftOrderId: order.shopifyDraftOrderId,
      notes: order.notes ?? "",
      taxRate: order.taxRate.toString(),
      customer: order.customer
        ? { id: order.customer.id, shopifyCustomerId: order.customer.shopifyCustomerId, name: order.customer.name, email: order.customer.email }
        : null,
      lineItems: order.lineItems.map((li) => ({
        clientId: li.id,
        productShopifyId: li.productShopifyId,
        variantShopifyId: li.variantShopifyId ?? "",
        productName: li.productName,
        variantName: li.variantName,
        weight: li.weight.toString(),
        unit: li.weightUnit as "LB" | "OZ" | "KG" | "G",
        pricePerUnit: li.pricePerUnit.toString(),
        total: parseFloat(li.total.toString()),
      })),
    },
    configuredProducts: configuredProducts.map((p) => ({
      ...p,
      pricePerUnit: p.pricePerUnit.toString(),
    })),
  });
};

// ─── Action ───────────────────────────────────────────────────────────────────

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const { orderId } = params;

  const formData = await request.formData();
  const lineItemsJson = formData.get("lineItemsJson") as string;
  const taxRateRaw = parseFloat(formData.get("taxRate") as string);
  const taxRate = isNaN(taxRateRaw) ? 0 : taxRateRaw;
  const notes = (formData.get("notes") as string) || null;

  let lineItems: LineItemDraft[];
  try {
    lineItems = JSON.parse(lineItemsJson);
  } catch {
    return json({ error: "Invalid line items data" }, { status: 400 });
  }

  if (!lineItems.length) {
    return json({ error: "Add at least one line item." }, { status: 400 });
  }

  const order = await prisma.weightOrder.findUnique({ where: { id: orderId } });
  if (!order) throw new Response("Order not found", { status: 404 });
  if (order.status !== "DRAFT") {
    return json({ error: "Only DRAFT orders can be edited." }, { status: 400 });
  }

  const subtotal = lineItems.reduce((sum, item) => sum + item.total, 0);
  const taxAmount = subtotal * (taxRate / 100);
  const total = subtotal + taxAmount;

  // Sync to Shopify draft order if one exists
  if (order.shopifyDraftOrderId) {
    const updateResp = await admin.graphql(DRAFT_ORDER_UPDATE, {
      variables: {
        id: order.shopifyDraftOrderId,
        input: {
          lineItems: lineItems.map((item) => ({
            variantId: item.variantShopifyId,
            quantity: 1,
            originalUnitPrice: item.total.toFixed(2),
            customAttributes: [
              { key: "_weight", value: item.weight },
              { key: "_weight_unit", value: item.unit },
              { key: "_price_per_unit", value: item.pricePerUnit },
            ],
          })),
          note: notes ?? undefined,
        },
      },
    });
    const updateData = await updateResp.json();
    const userErrors = updateData.data?.draftOrderUpdate?.userErrors ?? [];
    if (userErrors.length) {
      return json(
        { error: `Shopify error: ${userErrors.map((e: any) => e.message).join(", ")}` },
        { status: 400 }
      );
    }
  }

  // Replace line items and update totals atomically
  await prisma.$transaction([
    prisma.weightLineItem.deleteMany({ where: { orderId: orderId! } }),
    prisma.weightOrder.update({
      where: { id: orderId },
      data: {
        notes,
        taxRate,
        subtotal,
        taxAmount,
        total,
        lineItems: {
          create: lineItems.map((item) => ({
            productShopifyId: item.productShopifyId,
            variantShopifyId: item.variantShopifyId,
            productName: item.productName,
            variantName: item.variantName ?? null,
            weight: parseFloat(item.weight),
            weightUnit: item.unit,
            pricePerUnit: parseFloat(item.pricePerUnit),
            total: item.total,
          })),
        },
      },
    }),
  ]);

  return redirect(`/app/orders/${orderId}`);
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function EditOrder() {
  const { order, configuredProducts } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();

  const [lineItems, setLineItems] = useState<LineItemDraft[]>(order.lineItems as LineItemDraft[]);
  const [taxRate, setTaxRate] = useState(order.taxRate);
  const [notes, setNotes] = useState(order.notes);

  const productConfigMap = Object.fromEntries(
    configuredProducts.map((p) => [p.variantShopifyId, p])
  );

  const productSelectOptions = [
    { value: "", label: "Select a product…" },
    ...configuredProducts.map((p) => ({
      value: p.variantShopifyId,
      label: p.variantName ? `${p.productName} — ${p.variantName}` : p.productName,
    })),
  ];

  const addLineItem = useCallback(() => {
    setLineItems((prev) => [
      ...prev,
      {
        clientId: crypto.randomUUID(),
        productShopifyId: "",
        variantShopifyId: "",
        productName: "",
        variantName: null,
        weight: "",
        unit: "LB",
        pricePerUnit: "",
        total: 0,
      },
    ]);
  }, []);

  const removeLineItem = useCallback((clientId: string) => {
    setLineItems((prev) => prev.filter((item) => item.clientId !== clientId));
  }, []);

  const updateLineItem = useCallback((clientId: string, patch: Partial<LineItemDraft>) => {
    setLineItems((prev) =>
      prev.map((item) => {
        if (item.clientId !== clientId) return item;
        const updated = { ...item, ...patch };
        const w = parseFloat(updated.weight);
        const p = parseFloat(updated.pricePerUnit);
        updated.total = isNaN(w) || isNaN(p) ? 0 : parseFloat((w * p).toFixed(2));
        return updated;
      })
    );
  }, []);

  const handleProductChange = useCallback(
    (clientId: string, variantShopifyId: string) => {
      const config = productConfigMap[variantShopifyId];
      if (!config) return;
      updateLineItem(clientId, {
        variantShopifyId,
        productShopifyId: config.productShopifyId,
        productName: config.productName,
        variantName: config.variantName ?? null,
        pricePerUnit: config.pricePerUnit,
        unit: config.unit as LineItemDraft["unit"],
      });
    },
    [productConfigMap, updateLineItem]
  );

  const subtotal = lineItems.reduce((sum, item) => sum + item.total, 0);
  const taxRateNum = parseFloat(taxRate) || 0;
  const taxAmount = subtotal * (taxRateNum / 100);
  const grandTotal = subtotal + taxAmount;
  const fmt = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

  const isValid =
    lineItems.length > 0 &&
    lineItems.every((item) => item.variantShopifyId && parseFloat(item.weight) > 0);

  const handleSave = useCallback(() => {
    submit(
      { lineItemsJson: JSON.stringify(lineItems), taxRate, notes },
      { method: "post" }
    );
  }, [lineItems, taxRate, notes, submit]);

  return (
    <Page
      title={`Edit Order ${order.invoiceNumber ?? order.id.slice(-6).toUpperCase()}`}
      backAction={{ url: `/app/orders/${order.id}` }}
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

            {/* Customer (read-only) */}
            {order.customer && (
              <Card>
                <BlockStack gap="200">
                  <Text as="h2" variant="headingMd">Customer</Text>
                  <Text as="p" fontWeight="semibold">{order.customer.name}</Text>
                  <Text as="p" tone="subdued">{order.customer.email}</Text>
                </BlockStack>
              </Card>
            )}

            {/* Line Items */}
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">Line Items</Text>

                {lineItems.map((item) => (
                  <Card key={item.clientId}>
                    <BlockStack gap="300">
                      <InlineStack align="space-between">
                        <Text as="span" variant="headingSm">Item</Text>
                        <Button
                          icon={DeleteIcon}
                          tone="critical"
                          variant="plain"
                          onClick={() => removeLineItem(item.clientId)}
                          accessibilityLabel="Remove item"
                        />
                      </InlineStack>
                      <FormLayout>
                        <Select
                          label="Product"
                          options={productSelectOptions}
                          value={item.variantShopifyId}
                          onChange={(v) => handleProductChange(item.clientId, v)}
                        />
                        <FormLayout.Group>
                          <TextField
                            label={`Weight (${item.unit.toLowerCase()})`}
                            type="number"
                            value={item.weight}
                            onChange={(v) => updateLineItem(item.clientId, { weight: v })}
                            autoComplete="off"
                            min={0}
                            step={0.01}
                          />
                          <TextField
                            label={`Price / ${item.unit.toLowerCase()}`}
                            type="number"
                            value={item.pricePerUnit}
                            onChange={(v) => updateLineItem(item.clientId, { pricePerUnit: v })}
                            prefix="$"
                            autoComplete="off"
                            min={0}
                            step={0.01}
                          />
                        </FormLayout.Group>
                        {item.total > 0 && (
                          <Text as="p" fontWeight="semibold">
                            Line total: {fmt(item.total)}
                          </Text>
                        )}
                      </FormLayout>
                    </BlockStack>
                  </Card>
                ))}

                <Button onClick={addLineItem}>+ Add Line Item</Button>
              </BlockStack>
            </Card>

            {/* Notes */}
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">Notes</Text>
                <TextField
                  label="Order notes"
                  labelHidden
                  value={notes}
                  onChange={setNotes}
                  multiline={3}
                  placeholder="Internal notes, delivery instructions…"
                  autoComplete="off"
                />
              </BlockStack>
            </Card>
          </BlockStack>
        </Grid.Cell>

        {/* ── Summary sidebar ───────────────────────────────────── */}
        <Grid.Cell columnSpan={{ xs: 6, sm: 6, md: 6, lg: 4, xl: 4 }}>
          <BlockStack gap="400">
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">Order Total</Text>
                <TextField
                  label="Tax rate (%)"
                  type="number"
                  value={taxRate}
                  onChange={setTaxRate}
                  suffix="%"
                  min={0}
                  max={100}
                  step={0.1}
                  autoComplete="off"
                />
                <BlockStack gap="100">
                  <InlineStack align="space-between">
                    <Text as="span" tone="subdued">Subtotal</Text>
                    <Text as="span">{fmt(subtotal)}</Text>
                  </InlineStack>
                  {taxRateNum > 0 && (
                    <InlineStack align="space-between">
                      <Text as="span" tone="subdued">Tax ({taxRate}%)</Text>
                      <Text as="span">{fmt(taxAmount)}</Text>
                    </InlineStack>
                  )}
                  <Divider />
                  <InlineStack align="space-between">
                    <Text as="span" fontWeight="bold">Total</Text>
                    <Text as="span" variant="headingMd" fontWeight="bold">
                      {fmt(grandTotal)}
                    </Text>
                  </InlineStack>
                </BlockStack>
              </BlockStack>
            </Card>

            <Button variant="primary" onClick={handleSave} disabled={!isValid} fullWidth>
              Save Changes
            </Button>
            <Button url={`/app/orders/${order.id}`} variant="plain" fullWidth>
              Cancel
            </Button>
          </BlockStack>
        </Grid.Cell>
      </Grid>
    </Page>
  );
}
