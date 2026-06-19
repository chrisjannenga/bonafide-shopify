import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import {
  useActionData,
  useFetcher,
  useLoaderData,
  useNavigate,
  useSubmit,
} from "@remix-run/react";
import {
  Banner,
  BlockStack,
  Box,
  Button,
  Card,
  Combobox,
  Divider,
  FormLayout,
  Grid,
  InlineStack,
  Listbox,
  Page,
  Select,
  Text,
  TextField,
} from "@shopify/polaris";
import { DeleteIcon } from "@shopify/polaris-icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import type { CustomerSearchResult } from "./api.customers-search";
import type { CustomerPriceOverride } from "./api.customer-profile";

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

const DRAFT_ORDER_CREATE = `
  mutation DraftOrderCreate($input: DraftOrderInput!) {
    draftOrderCreate(input: $input) {
      draftOrder {
        id
        name
      }
      userErrors {
        field
        message
      }
    }
  }
`;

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

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const [configuredProducts, invoiceSettings] = await Promise.all([
    prisma.productPriceConfig.findMany({
      where: { active: true },
      orderBy: { productName: "asc" },
    }),
    prisma.invoiceSettings.findUnique({ where: { shop: session.shop } }),
  ]);

  return json({
    configuredProducts: configuredProducts.map((p) => ({
      ...p,
      pricePerUnit: p.pricePerUnit.toString(),
    })),
    nextInvoiceNumber: invoiceSettings
      ? `${invoiceSettings.invoicePrefix}${invoiceSettings.nextInvoiceNumber}`
      : "INV-1000",
  });
};

// ─── Action ───────────────────────────────────────────────────────────────────

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  if (intent !== "save-draft" && intent !== "confirm-order") {
    return json({ error: "Unknown intent" }, { status: 400 });
  }

  const shopifyCustomerId = formData.get("shopifyCustomerId") as string;
  const customerName = formData.get("customerName") as string;
  const customerEmail = formData.get("customerEmail") as string;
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
    return json({ error: "Add at least one line item before saving." }, { status: 400 });
  }

  // Calculate totals
  const subtotal = lineItems.reduce((sum, item) => sum + item.total, 0);
  const taxAmount = subtotal * (taxRate / 100);
  const total = subtotal + taxAmount;

  // Upsert customer in local DB
  const customer = await prisma.customer.upsert({
    where: { shopifyCustomerId },
    create: {
      shopifyCustomerId,
      name: customerName,
      email: customerEmail,
      type: "RESTAURANT",
    },
    update: { name: customerName, email: customerEmail },
  });

  // Generate invoice number atomically
  const invoiceNumber = await prisma.$transaction(async (tx) => {
    const settings = await tx.invoiceSettings.upsert({
      where: { shop: session.shop },
      create: {
        shop: session.shop,
        businessName: "",
        businessAddress: "",
        businessPhone: "",
        businessWebsite: "",
      },
      update: {},
      select: { invoicePrefix: true, nextInvoiceNumber: true },
    });
    await tx.invoiceSettings.update({
      where: { shop: session.shop },
      data: { nextInvoiceNumber: { increment: 1 } },
    });
    return `${settings.invoicePrefix}${settings.nextInvoiceNumber}`;
  });

  // Build Shopify draft order input
  const draftOrderInput = {
    customerId: shopifyCustomerId,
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
    customAttributes: [{ key: "_bonafide_invoice", value: invoiceNumber }],
  };

  // Create Shopify draft order
  const draftResp = await admin.graphql(DRAFT_ORDER_CREATE, {
    variables: { input: draftOrderInput },
  });
  const draftData = await draftResp.json();
  const { draftOrder, userErrors } = draftData.data?.draftOrderCreate ?? {};

  if (userErrors?.length) {
    return json(
      { error: `Shopify error: ${userErrors.map((e: any) => e.message).join(", ")}` },
      { status: 400 }
    );
  }

  // Optionally complete (confirm) the draft order
  let shopifyOrderId: string | null = null;
  let shopifyOrderNumber: string | null = null;
  let status: "DRAFT" | "CONFIRMED" = "DRAFT";

  if (intent === "confirm-order") {
    const completeResp = await admin.graphql(DRAFT_ORDER_COMPLETE, {
      variables: { id: draftOrder.id },
    });
    const completeData = await completeResp.json();
    const completed = completeData.data?.draftOrderComplete?.draftOrder;
    if (completed?.order) {
      shopifyOrderId = completed.order.id;
      shopifyOrderNumber = String(completed.order.orderNumber);
      status = "CONFIRMED";
    }
  }

  // Save WeightOrder + WeightLineItems to local DB
  const weightOrder = await prisma.weightOrder.create({
    data: {
      shopifyDraftOrderId: draftOrder.id,
      shopifyOrderId,
      shopifyOrderNumber,
      customerId: customer.id,
      invoiceNumber,
      status,
      channel: "ADMIN",
      subtotal,
      taxRate,
      taxAmount,
      total,
      notes,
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
  });

  return redirect(`/app/orders/${weightOrder.id}`);
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function NewOrder() {
  const { configuredProducts, nextInvoiceNumber } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigate = useNavigate();

  // Customer search state
  const [customerInput, setCustomerInput] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerSearchResult | null>(null);
  const customerFetcher = useFetcher<{ customers: CustomerSearchResult[] }>();
  const profileFetcher = useFetcher<{ customerId: string | null; priceLists: CustomerPriceOverride[] }>();

  // Customer price overrides keyed by variantShopifyId
  const customerOverrides = Object.fromEntries(
    (profileFetcher.data?.priceLists ?? []).map((pl) => [pl.variantShopifyId, pl])
  );

  // Line items state
  const [lineItems, setLineItems] = useState<LineItemDraft[]>([]);

  // Order meta
  const [taxRate, setTaxRate] = useState("0");
  const [notes, setNotes] = useState("");

  // Hidden input ref for serialized line items
  const lineItemsInputRef = useRef<HTMLInputElement>(null);

  // Customer search
  const handleCustomerInput = useCallback(
    (value: string) => {
      setCustomerInput(value);
      setSelectedCustomer(null);
      if (value.length >= 2) {
        customerFetcher.load(
          `/api/customers-search?q=${encodeURIComponent(value)}`
        );
      }
    },
    [customerFetcher]
  );

  const handleCustomerSelect = useCallback(
    (encodedValue: string) => {
      const c = JSON.parse(encodedValue) as CustomerSearchResult;
      setSelectedCustomer(c);
      setCustomerInput(`${c.displayName} (${c.email})`);
      // Load customer price overrides
      profileFetcher.load(
        `/api/customer-profile?shopifyCustomerId=${encodeURIComponent(c.shopifyId)}`
      );
    },
    [profileFetcher]
  );

  const customerOptions = (customerFetcher.data?.customers ?? []).map((c) => ({
    value: JSON.stringify(c),
    label: `${c.displayName} — ${c.email}`,
  }));

  // Line items helpers
  const productConfigMap = Object.fromEntries(
    configuredProducts.map((p) => [p.variantShopifyId, p])
  );

  const productSelectOptions = [
    { value: "", label: "Select a product…" },
    ...configuredProducts.map((p) => ({
      value: p.variantShopifyId,
      label: p.variantName
        ? `${p.productName} — ${p.variantName}`
        : p.productName,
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

  const updateLineItem = useCallback(
    (clientId: string, patch: Partial<LineItemDraft>) => {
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
    },
    []
  );

  const handleProductChange = useCallback(
    (clientId: string, variantShopifyId: string) => {
      const config = productConfigMap[variantShopifyId];
      if (!config) return;
      // Customer-specific price takes precedence over the global product default
      const override = customerOverrides[variantShopifyId];
      updateLineItem(clientId, {
        variantShopifyId,
        productShopifyId: config.productShopifyId,
        productName: config.productName,
        variantName: config.variantName ?? null,
        pricePerUnit: override ? override.pricePerUnit : config.pricePerUnit,
        unit: (override ? override.unit : config.unit) as LineItemDraft["unit"],
      });
    },
    [productConfigMap, customerOverrides, updateLineItem]
  );

  // Computed totals
  const subtotal = lineItems.reduce((sum, item) => sum + item.total, 0);
  const taxRateNum = parseFloat(taxRate) || 0;
  const taxAmount = subtotal * (taxRateNum / 100);
  const grandTotal = subtotal + taxAmount;

  const fmt = (n: number) =>
    n.toLocaleString("en-US", { style: "currency", currency: "USD" });

  // Submit handler
  const handleSubmit = useCallback(
    (intent: "save-draft" | "confirm-order") => {
      if (!selectedCustomer) return;
      submit(
        {
          intent,
          shopifyCustomerId: selectedCustomer.shopifyId,
          customerName: selectedCustomer.displayName,
          customerEmail: selectedCustomer.email,
          lineItemsJson: JSON.stringify(lineItems),
          taxRate,
          notes,
        },
        { method: "post" }
      );
    },
    [selectedCustomer, lineItems, taxRate, notes, submit]
  );

  const isValid = !!selectedCustomer && lineItems.length > 0 &&
    lineItems.every((item) => item.variantShopifyId && parseFloat(item.weight) > 0);

  if (configuredProducts.length === 0) {
    return (
      <Page title="New Order" backAction={{ url: "/app/orders" }}>
        <Banner tone="warning">
          <p>
            No products have been configured yet.{" "}
            <a href="/app/products">Configure product prices</a> before creating
            an order.
          </p>
        </Banner>
      </Page>
    );
  }

  return (
    <Page
      title="New Order"
      subtitle={`Invoice # ${nextInvoiceNumber}`}
      backAction={{ url: "/app/orders" }}
    >
      <Grid>
        {/* ── Main column ─────────────────────────────────────── */}
        <Grid.Cell columnSpan={{ xs: 6, sm: 6, md: 6, lg: 8, xl: 8 }}>
          <BlockStack gap="400">
            {actionData?.error && (
              <Banner tone="critical">
                <p>{actionData.error}</p>
              </Banner>
            )}

            {/* Customer */}
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">
                  Customer
                </Text>
                <Combobox
                  activator={
                    <Combobox.TextField
                      label="Search customer"
                      value={customerInput}
                      onChange={handleCustomerInput}
                      placeholder="Start typing a name or email…"
                      autoComplete="off"
                    />
                  }
                >
                  {customerOptions.length > 0 ? (
                    <Listbox onSelect={handleCustomerSelect}>
                      {customerOptions.map((opt) => (
                        <Listbox.Option key={opt.value} value={opt.value}>
                          {opt.label}
                        </Listbox.Option>
                      ))}
                    </Listbox>
                  ) : customerInput.length >= 2 && customerFetcher.state === "idle" ? (
                    <Listbox onSelect={() => {}}>
                      <Listbox.Option value="" disabled>
                        No customers found
                      </Listbox.Option>
                    </Listbox>
                  ) : null}
                </Combobox>
                {selectedCustomer && (
                  <Box
                    padding="200"
                    background="bg-surface-success"
                    borderRadius="200"
                  >
                    <InlineStack gap="200" blockAlign="center">
                      <Text as="span" variant="bodyMd" fontWeight="semibold">
                        {selectedCustomer.displayName}
                      </Text>
                      <Text as="span" variant="bodySm" tone="subdued">
                        {selectedCustomer.email}
                      </Text>
                    </InlineStack>
                  </Box>
                )}
              </BlockStack>
            </Card>

            {/* Line Items */}
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">
                  Line Items
                </Text>

                {lineItems.length > 0 && (
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid #e1e3e5" }}>
                          <th style={thStyle}>Product</th>
                          <th style={thStyle}>Weight</th>
                          <th style={thStyle}>Unit</th>
                          <th style={thStyle}>Price / Unit</th>
                          <th style={{ ...thStyle, textAlign: "right" }}>Total</th>
                          <th style={{ width: 40 }} />
                        </tr>
                      </thead>
                      <tbody>
                        {lineItems.map((item) => (
                          <tr key={item.clientId} style={{ borderBottom: "1px solid #f1f2f3" }}>
                            <td style={tdStyle}>
                              <Select
                                label=""
                                labelHidden
                                options={productSelectOptions}
                                value={item.variantShopifyId}
                                onChange={(val) =>
                                  handleProductChange(item.clientId, val)
                                }
                              />
                            </td>
                            <td style={{ ...tdStyle, width: 110 }}>
                              <TextField
                                label=""
                                labelHidden
                                type="number"
                                value={item.weight}
                                onChange={(val) =>
                                  updateLineItem(item.clientId, { weight: val })
                                }
                                min={0}
                                step={0.01}
                                placeholder="0.00"
                                autoComplete="off"
                              />
                            </td>
                            <td style={{ ...tdStyle, width: 90 }}>
                              <Select
                                label=""
                                labelHidden
                                options={[
                                  { value: "LB", label: "LB" },
                                  { value: "OZ", label: "OZ" },
                                  { value: "KG", label: "KG" },
                                  { value: "G", label: "G" },
                                ]}
                                value={item.unit}
                                onChange={(val) =>
                                  updateLineItem(item.clientId, {
                                    unit: val as LineItemDraft["unit"],
                                  })
                                }
                              />
                            </td>
                            <td style={{ ...tdStyle, width: 110 }}>
                              <TextField
                                label=""
                                labelHidden
                                type="number"
                                value={item.pricePerUnit}
                                onChange={(val) =>
                                  updateLineItem(item.clientId, {
                                    pricePerUnit: val,
                                  })
                                }
                                min={0}
                                step={0.01}
                                placeholder="0.00"
                                prefix="$"
                                autoComplete="off"
                              />
                            </td>
                            <td style={{ ...tdStyle, textAlign: "right", fontWeight: 600, whiteSpace: "nowrap" }}>
                              {fmt(item.total)}
                            </td>
                            <td style={{ padding: "8px 4px" }}>
                              <Button
                                icon={DeleteIcon}
                                tone="critical"
                                variant="plain"
                                onClick={() => removeLineItem(item.clientId)}
                                accessibilityLabel="Remove line item"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <Button onClick={addLineItem} variant="plain">
                  + Add Line Item
                </Button>
              </BlockStack>
            </Card>
          </BlockStack>
        </Grid.Cell>

        {/* ── Summary column ──────────────────────────────────── */}
        <Grid.Cell columnSpan={{ xs: 6, sm: 6, md: 6, lg: 4, xl: 4 }}>
          <BlockStack gap="400">
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  Order Summary
                </Text>

                <BlockStack gap="200">
                  <InlineStack align="space-between">
                    <Text as="span" tone="subdued">Subtotal</Text>
                    <Text as="span">{fmt(subtotal)}</Text>
                  </InlineStack>

                  <InlineStack align="space-between" blockAlign="center">
                    <Text as="span" tone="subdued">Tax rate</Text>
                    <div style={{ width: 90 }}>
                      <TextField
                        label=""
                        labelHidden
                        type="number"
                        value={taxRate}
                        onChange={setTaxRate}
                        min={0}
                        max={100}
                        step={0.1}
                        suffix="%"
                        autoComplete="off"
                      />
                    </div>
                  </InlineStack>

                  {taxRateNum > 0 && (
                    <InlineStack align="space-between">
                      <Text as="span" tone="subdued">Tax</Text>
                      <Text as="span">{fmt(taxAmount)}</Text>
                    </InlineStack>
                  )}

                  <Divider />

                  <InlineStack align="space-between">
                    <Text as="span" variant="bodyMd" fontWeight="bold">Total</Text>
                    <Text as="span" variant="bodyLg" fontWeight="bold">
                      {fmt(grandTotal)}
                    </Text>
                  </InlineStack>
                </BlockStack>

                <TextField
                  label="Notes"
                  value={notes}
                  onChange={setNotes}
                  multiline={3}
                  placeholder="Delivery instructions, special requests…"
                  autoComplete="off"
                />

                <BlockStack gap="200">
                  <Button
                    variant="primary"
                    onClick={() => handleSubmit("confirm-order")}
                    disabled={!isValid}
                    fullWidth
                  >
                    Create & Confirm Order
                  </Button>
                  <Button
                    onClick={() => handleSubmit("save-draft")}
                    disabled={!isValid}
                    fullWidth
                  >
                    Save as Draft
                  </Button>
                  <Button
                    variant="plain"
                    onClick={() => navigate("/app/orders")}
                    fullWidth
                  >
                    Cancel
                  </Button>
                </BlockStack>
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
  padding: "6px 8px",
  verticalAlign: "middle",
};
