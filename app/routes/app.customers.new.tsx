import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useActionData, useFetcher, useNavigate } from "@remix-run/react";
import {
  Banner,
  BlockStack,
  Box,
  Button,
  Card,
  Combobox,
  FormLayout,
  InlineStack,
  Listbox,
  Page,
  Select,
  Text,
  TextField,
} from "@shopify/polaris";
import { useCallback, useState } from "react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import type { CustomerSearchResult } from "./api.customers-search";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};

export const action = async ({ request }: ActionFunctionArgs) => {
  await authenticate.admin(request);
  const formData = await request.formData();

  const name = (formData.get("name") as string)?.trim();
  const email = (formData.get("email") as string)?.trim().toLowerCase();
  const phone = (formData.get("phone") as string)?.trim() || null;
  const type = formData.get("type") as "RETAIL" | "RESTAURANT";
  const notes = (formData.get("notes") as string)?.trim() || null;
  const deliveryPreference =
    (formData.get("deliveryPreference") as string)?.trim() || null;
  const shopifyCustomerId =
    (formData.get("shopifyCustomerId") as string) || null;

  if (!name || !email) {
    return json({ error: "Name and email are required." }, { status: 400 });
  }

  const existing = await prisma.customer.findFirst({ where: { email } });
  if (existing) {
    return json(
      { error: `A customer with email ${email} already exists.` },
      { status: 400 }
    );
  }

  const customer = await prisma.customer.create({
    data: { name, email, phone, type, notes, deliveryPreference, shopifyCustomerId },
  });

  return redirect(`/app/customers/${customer.id}`);
};

export default function NewCustomer() {
  const actionData = useActionData<typeof action>();
  const navigate = useNavigate();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [type, setType] = useState<"RETAIL" | "RESTAURANT">("RESTAURANT");
  const [notes, setNotes] = useState("");
  const [deliveryPreference, setDeliveryPreference] = useState("");

  // Optional Shopify customer linking
  const [shopifyInput, setShopifyInput] = useState("");
  const [linkedShopifyId, setLinkedShopifyId] = useState("");
  const searchFetcher = useFetcher<{ customers: CustomerSearchResult[] }>();

  const handleShopifySearch = useCallback(
    (value: string) => {
      setShopifyInput(value);
      if (value.length >= 2) {
        searchFetcher.load(
          `/api/customers-search?q=${encodeURIComponent(value)}`
        );
      }
    },
    [searchFetcher]
  );

  const handleShopifySelect = useCallback(
    (encoded: string) => {
      const c = JSON.parse(encoded) as CustomerSearchResult;
      setLinkedShopifyId(c.shopifyId);
      setShopifyInput(`${c.displayName} (${c.email})`);
      if (!name) setName(c.displayName);
      if (!email) setEmail(c.email);
      if (!phone && c.phone) setPhone(c.phone);
    },
    [name, email, phone]
  );

  const shopifyOptions = (searchFetcher.data?.customers ?? []).map((c) => ({
    value: JSON.stringify(c),
    label: `${c.displayName} — ${c.email}`,
  }));

  return (
    <Page title="New Customer" backAction={{ url: "/app/customers" }}>
      <form method="post">
        <input type="hidden" name="shopifyCustomerId" value={linkedShopifyId} />

        <BlockStack gap="400">
          {actionData?.error && (
            <Banner tone="critical">
              <p>{actionData.error}</p>
            </Banner>
          )}

          {/* Optional Shopify link */}
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">
                Link to Shopify Customer
              </Text>
              <Text as="p" variant="bodyMd" tone="subdued">
                Optional. Links this customer record to their existing Shopify
                account so orders sync automatically.
              </Text>
              <Combobox
                activator={
                  <Combobox.TextField
                    label="Search existing Shopify customers"
                    value={shopifyInput}
                    onChange={handleShopifySearch}
                    placeholder="Type a name or email…"
                    autoComplete="off"
                    helpText={
                      linkedShopifyId
                        ? "✓ Linked to Shopify customer"
                        : undefined
                    }
                  />
                }
              >
                {shopifyOptions.length > 0 ? (
                  <Listbox onSelect={handleShopifySelect}>
                    {shopifyOptions.map((opt) => (
                      <Listbox.Option key={opt.value} value={opt.value}>
                        {opt.label}
                      </Listbox.Option>
                    ))}
                  </Listbox>
                ) : shopifyInput.length >= 2 &&
                  searchFetcher.state === "idle" ? (
                  <Listbox onSelect={() => {}}>
                    <Listbox.Option value="" disabled>
                      No customers found
                    </Listbox.Option>
                  </Listbox>
                ) : null}
              </Combobox>
            </BlockStack>
          </Card>

          {/* Customer details */}
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">
                Customer Details
              </Text>
              <FormLayout>
                <FormLayout.Group>
                  <TextField
                    label="Name"
                    name="name"
                    value={name}
                    onChange={setName}
                    autoComplete="off"
                    requiredIndicator
                  />
                  <TextField
                    label="Email"
                    name="email"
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
                    name="phone"
                    value={phone}
                    onChange={setPhone}
                    autoComplete="off"
                  />
                  <Select
                    label="Customer Type"
                    name="type"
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
                  name="notes"
                  value={notes}
                  onChange={setNotes}
                  multiline={3}
                  placeholder="Payment terms, account rep, special requirements…"
                  autoComplete="off"
                />
                <TextField
                  label="Delivery Preference"
                  name="deliveryPreference"
                  value={deliveryPreference}
                  onChange={setDeliveryPreference}
                  multiline={2}
                  placeholder="e.g. Tuesday deliveries only, call ahead 30 min…"
                  autoComplete="off"
                />
              </FormLayout>
            </BlockStack>
          </Card>

          <Box paddingBlockEnd="400">
            <InlineStack align="end" gap="300">
              <Button onClick={() => navigate("/app/customers")}>Cancel</Button>
              <Button variant="primary" submit>
                Create Customer
              </Button>
            </InlineStack>
          </Box>
        </BlockStack>
      </form>
    </Page>
  );
}
