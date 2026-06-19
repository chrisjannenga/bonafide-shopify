import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useActionData, useLoaderData, useSubmit } from "@remix-run/react";
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  Card,
  Divider,
  FormLayout,
  Grid,
  IndexTable,
  InlineStack,
  Page,
  Select,
  Text,
  TextField,
} from "@shopify/polaris";
import { useState, useCallback } from "react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import type { OrderStatus } from "@prisma/client";

// ─── Loader ───────────────────────────────────────────────────────────────────

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const { customerId } = params;

  const [customer, configuredProducts] = await Promise.all([
    prisma.customer.findUnique({
      where: { id: customerId },
      include: {
        priceLists: { orderBy: { productName: "asc" } },
        orders: {
          orderBy: { createdAt: "desc" },
          take: 10,
          select: {
            id: true,
            invoiceNumber: true,
            status: true,
            total: true,
            createdAt: true,
          },
        },
      },
    }),
    prisma.productPriceConfig.findMany({
      where: { active: true },
      orderBy: { productName: "asc" },
    }),
  ]);

  if (!customer) {
    throw new Response("Customer not found", { status: 404 });
  }

  return json({
    customer: {
      ...customer,
      priceLists: customer.priceLists.map((pl) => ({
        ...pl,
        pricePerUnit: pl.pricePerUnit.toString(),
      })),
      orders: customer.orders.map((o) => ({
        ...o,
        total: o.total.toString(),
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
  await authenticate.admin(request);
  const { customerId } = params;
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  const customer = await prisma.customer.findUnique({ where: { id: customerId } });
  if (!customer) throw new Response("Customer not found", { status: 404 });

  if (intent === "update") {
    const name = (formData.get("name") as string)?.trim();
    const email = (formData.get("email") as string)?.trim().toLowerCase();
    const phone = (formData.get("phone") as string)?.trim() || null;
    const type = formData.get("type") as "RETAIL" | "RESTAURANT";
    const notes = (formData.get("notes") as string)?.trim() || null;
    const deliveryPreference =
      (formData.get("deliveryPreference") as string)?.trim() || null;

    if (!name || !email) {
      return json({ error: "Name and email are required." }, { status: 400 });
    }

    const conflict = await prisma.customer.findFirst({
      where: { email, id: { not: customerId } },
    });
    if (conflict) {
      return json(
        { error: `Another customer already uses email ${email}.` },
        { status: 400 }
      );
    }

    await prisma.customer.update({
      where: { id: customerId },
      data: { name, email, phone, type, notes, deliveryPreference },
    });

    return redirect(`/app/customers/${customerId}`);
  }

  if (intent === "save-price") {
    const variantShopifyId = formData.get("variantShopifyId") as string;
    const productShopifyId = formData.get("productShopifyId") as string;
    const productName = formData.get("productName") as string;
    const pricePerUnitRaw = parseFloat(formData.get("pricePerUnit") as string);
    const unit = formData.get("unit") as "LB" | "OZ" | "KG" | "G";

    if (!variantShopifyId || isNaN(pricePerUnitRaw) || pricePerUnitRaw <= 0) {
      return json({ error: "A valid product and price are required." }, { status: 400 });
    }

    await prisma.customerPriceList.upsert({
      where: { customerId_variantShopifyId: { customerId: customerId!, variantShopifyId } },
      create: {
        customerId: customerId!,
        variantShopifyId,
        productShopifyId,
        productName,
        pricePerUnit: pricePerUnitRaw,
        unit,
      },
      update: { pricePerUnit: pricePerUnitRaw, unit },
    });

    return redirect(`/app/customers/${customerId}`);
  }

  if (intent === "remove-price") {
    const priceListId = formData.get("priceListId") as string;
    await prisma.customerPriceList.delete({ where: { id: priceListId } });
    return redirect(`/app/customers/${customerId}`);
  }

  return json({ error: "Unknown intent" }, { status: 400 });
};

// ─── Status badge map ─────────────────────────────────────────────────────────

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

export default function CustomerDetail() {
  const { customer, configuredProducts } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();

  // Edit form state
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(customer.name);
  const [email, setEmail] = useState(customer.email);
  const [phone, setPhone] = useState(customer.phone ?? "");
  const [type, setType] = useState<"RETAIL" | "RESTAURANT">(customer.type as "RETAIL" | "RESTAURANT");
  const [notes, setNotes] = useState(customer.notes ?? "");
  const [deliveryPreference, setDeliveryPreference] = useState(customer.deliveryPreference ?? "");

  // Price override state
  const [selectedVariant, setSelectedVariant] = useState("");
  const [overridePrice, setOverridePrice] = useState("");

  const handleCancelEdit = useCallback(() => {
    setName(customer.name);
    setEmail(customer.email);
    setPhone(customer.phone ?? "");
    setType(customer.type as "RETAIL" | "RESTAURANT");
    setNotes(customer.notes ?? "");
    setDeliveryPreference(customer.deliveryPreference ?? "");
    setEditing(false);
  }, [customer]);

  const handleSaveInfo = useCallback(() => {
    submit(
      { intent: "update", name, email, phone, type, notes, deliveryPreference },
      { method: "post" }
    );
  }, [name, email, phone, type, notes, deliveryPreference, submit]);

  const handleSavePrice = useCallback(() => {
    if (!selectedVariant || !overridePrice) return;
    const config = configuredProducts.find((p) => p.variantShopifyId === selectedVariant);
    if (!config) return;
    submit(
      {
        intent: "save-price",
        variantShopifyId: config.variantShopifyId,
        productShopifyId: config.productShopifyId,
        productName: config.variantName
          ? `${config.productName} — ${config.variantName}`
          : config.productName,
        pricePerUnit: overridePrice,
        unit: config.unit,
      },
      { method: "post" }
    );
    setSelectedVariant("");
    setOverridePrice("");
  }, [selectedVariant, overridePrice, configuredProducts, submit]);

  const handleRemovePrice = useCallback(
    (priceListId: string) => {
      submit({ intent: "remove-price", priceListId }, { method: "post" });
    },
    [submit]
  );

  const productOptions = [
    { value: "", label: "Select a product…" },
    ...configuredProducts.map((p) => ({
      value: p.variantShopifyId,
      label: p.variantName ? `${p.productName} — ${p.variantName}` : p.productName,
    })),
  ];

  const fmt = (s: string) =>
    parseFloat(s).toLocaleString("en-US", { style: "currency", currency: "USD" });

  // Build a lookup of existing price overrides for this customer
  const existingOverrides = Object.fromEntries(
    customer.priceLists.map((pl) => [pl.variantShopifyId ?? "", pl])
  );

  // When variant is selected for adding an override, pre-fill current override or product default
  const handleVariantChange = useCallback(
    (val: string) => {
      setSelectedVariant(val);
      if (!val) { setOverridePrice(""); return; }
      const existing = existingOverrides[val];
      if (existing) {
        setOverridePrice(existing.pricePerUnit);
      } else {
        const config = configuredProducts.find((p) => p.variantShopifyId === val);
        setOverridePrice(config?.pricePerUnit ?? "");
      }
    },
    [existingOverrides, configuredProducts]
  );

  return (
    <Page
      title={customer.name}
      backAction={{ url: "/app/customers" }}
      subtitle={customer.email}
      titleMetadata={
        <Badge tone={customer.type === "RESTAURANT" ? "info" : undefined}>
          {customer.type === "RESTAURANT" ? "Restaurant" : "Retail"}
        </Badge>
      }
      primaryAction={
        !editing
          ? { content: "Edit", onAction: () => setEditing(true) }
          : undefined
      }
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

            {/* Customer Info */}
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">Customer Info</Text>

                {editing ? (
                  <BlockStack gap="300">
                    <FormLayout>
                      <FormLayout.Group>
                        <TextField
                          label="Name"
                          value={name}
                          onChange={setName}
                          autoComplete="off"
                          requiredIndicator
                        />
                        <TextField
                          label="Email"
                          type="email"
                          value={email}
                          onChange={setEmail}
                          autoComplete="off"
                          requiredIndicator
                        />
                      </FormLayout.Group>
                      <FormLayout.Group>
                        <TextField
                          label="Phone"
                          value={phone}
                          onChange={setPhone}
                          autoComplete="off"
                        />
                        <Select
                          label="Customer Type"
                          options={[
                            { value: "RESTAURANT", label: "Restaurant (B2B)" },
                            { value: "RETAIL", label: "Retail" },
                          ]}
                          value={type}
                          onChange={(v) => setType(v as "RETAIL" | "RESTAURANT")}
                        />
                      </FormLayout.Group>
                      <TextField
                        label="Internal Notes"
                        value={notes}
                        onChange={setNotes}
                        multiline={3}
                        placeholder="Payment terms, account rep, special requirements…"
                        autoComplete="off"
                      />
                      <TextField
                        label="Delivery Preference"
                        value={deliveryPreference}
                        onChange={setDeliveryPreference}
                        multiline={2}
                        placeholder="e.g. Tuesday deliveries only, call ahead 30 min…"
                        autoComplete="off"
                      />
                    </FormLayout>
                    <InlineStack gap="200">
                      <Button variant="primary" onClick={handleSaveInfo}>
                        Save Changes
                      </Button>
                      <Button onClick={handleCancelEdit}>Cancel</Button>
                    </InlineStack>
                  </BlockStack>
                ) : (
                  <BlockStack gap="200">
                    <InlineStack align="space-between">
                      <Text as="span" tone="subdued">Phone</Text>
                      <Text as="span">{customer.phone || "—"}</Text>
                    </InlineStack>
                    <Divider />
                    {customer.notes && (
                      <>
                        <Text as="p" variant="bodySm" tone="subdued">Notes</Text>
                        <Text as="p">{customer.notes}</Text>
                        <Divider />
                      </>
                    )}
                    {customer.deliveryPreference && (
                      <>
                        <Text as="p" variant="bodySm" tone="subdued">Delivery Preference</Text>
                        <Text as="p">{customer.deliveryPreference}</Text>
                      </>
                    )}
                    {!customer.notes && !customer.deliveryPreference && (
                      <Text as="p" tone="subdued">No additional info.</Text>
                    )}
                  </BlockStack>
                )}
              </BlockStack>
            </Card>

            {/* Custom Price Overrides */}
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">Custom Prices</Text>
                <Text as="p" variant="bodyMd" tone="subdued">
                  Override per-product prices for this customer. These take precedence
                  over the default price config when creating orders.
                </Text>

                {customer.priceLists.length > 0 && (
                  <Box paddingBlockEnd="200">
                    <IndexTable
                      resourceName={{ singular: "price", plural: "prices" }}
                      itemCount={customer.priceLists.length}
                      headings={[
                        { title: "Product" },
                        { title: "Custom Price" },
                        { title: "" },
                      ]}
                      selectable={false}
                    >
                      {customer.priceLists.map((pl, index) => (
                        <IndexTable.Row
                          id={pl.id}
                          key={pl.id}
                          position={index}
                        >
                          <IndexTable.Cell>
                            <Text as="span" variant="bodyMd">{pl.productName}</Text>
                          </IndexTable.Cell>
                          <IndexTable.Cell>
                            <Text as="span" fontWeight="semibold">
                              {fmt(pl.pricePerUnit)}/{pl.unit.toLowerCase()}
                            </Text>
                          </IndexTable.Cell>
                          <IndexTable.Cell>
                            <Button
                              tone="critical"
                              variant="plain"
                              size="slim"
                              onClick={() => handleRemovePrice(pl.id)}
                            >
                              Remove
                            </Button>
                          </IndexTable.Cell>
                        </IndexTable.Row>
                      ))}
                    </IndexTable>
                  </Box>
                )}

                <Divider />
                <Text as="p" variant="bodySm" tone="subdued">
                  Add or update a price override:
                </Text>
                <FormLayout>
                  <FormLayout.Group>
                    <Select
                      label="Product"
                      options={productOptions}
                      value={selectedVariant}
                      onChange={handleVariantChange}
                    />
                    <TextField
                      label="Price per unit"
                      type="number"
                      value={overridePrice}
                      onChange={setOverridePrice}
                      prefix="$"
                      min={0}
                      step={0.01}
                      placeholder="0.00"
                      autoComplete="off"
                    />
                  </FormLayout.Group>
                </FormLayout>
                <Box>
                  <Button
                    variant="primary"
                    onClick={handleSavePrice}
                    disabled={!selectedVariant || !overridePrice || parseFloat(overridePrice) <= 0}
                  >
                    Save Price Override
                  </Button>
                </Box>
              </BlockStack>
            </Card>
          </BlockStack>
        </Grid.Cell>

        {/* ── Sidebar ──────────────────────────────────────────── */}
        <Grid.Cell columnSpan={{ xs: 6, sm: 6, md: 6, lg: 4, xl: 4 }}>
          <BlockStack gap="400">
            {/* Quick stats */}
            <Card>
              <BlockStack gap="200">
                <Text as="h2" variant="headingMd">Account</Text>
                <InlineStack align="space-between">
                  <Text as="span" tone="subdued">Type</Text>
                  <Badge tone={customer.type === "RESTAURANT" ? "info" : undefined}>
                    {customer.type === "RESTAURANT" ? "Restaurant" : "Retail"}
                  </Badge>
                </InlineStack>
                <InlineStack align="space-between">
                  <Text as="span" tone="subdued">Orders</Text>
                  <Text as="span" fontWeight="semibold">
                    {customer.orders.length}
                  </Text>
                </InlineStack>
                {customer.shopifyCustomerId && (
                  <InlineStack align="space-between">
                    <Text as="span" tone="subdued">Shopify linked</Text>
                    <Badge tone="success">Yes</Badge>
                  </InlineStack>
                )}
              </BlockStack>
            </Card>

            {/* Recent Orders */}
            <Card>
              <BlockStack gap="300">
                <InlineStack align="space-between" blockAlign="center">
                  <Text as="h2" variant="headingMd">Recent Orders</Text>
                  <Button
                    variant="plain"
                    url={`/app/orders/new`}
                    size="slim"
                  >
                    New Order
                  </Button>
                </InlineStack>

                {customer.orders.length === 0 ? (
                  <Text as="p" tone="subdued">No orders yet.</Text>
                ) : (
                  <BlockStack gap="200">
                    {customer.orders.map((order) => {
                      const badge = STATUS_BADGE[order.status as OrderStatus];
                      return (
                        <Box
                          key={order.id}
                          padding="200"
                          background="bg-surface-secondary"
                          borderRadius="200"
                        >
                          <InlineStack align="space-between" blockAlign="center">
                            <BlockStack gap="100">
                              <Text as="span" variant="bodyMd" fontWeight="semibold">
                                {order.invoiceNumber ?? order.id.slice(-6).toUpperCase()}
                              </Text>
                              <Text as="span" variant="bodySm" tone="subdued">
                                {new Date(order.createdAt).toLocaleDateString("en-US", {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                })}
                              </Text>
                            </BlockStack>
                            <BlockStack gap="100" inlineAlign="end">
                              <Badge tone={badge.tone}>{badge.label}</Badge>
                              <Text as="span" variant="bodyMd" fontWeight="semibold">
                                {fmt(order.total)}
                              </Text>
                            </BlockStack>
                          </InlineStack>
                          <Box paddingBlockStart="200">
                            <Button
                              variant="plain"
                              size="slim"
                              url={`/app/orders/${order.id}`}
                            >
                              View order →
                            </Button>
                          </Box>
                        </Box>
                      );
                    })}
                  </BlockStack>
                )}
              </BlockStack>
            </Card>
          </BlockStack>
        </Grid.Cell>
      </Grid>
    </Page>
  );
}
