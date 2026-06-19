import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useSubmit } from "@remix-run/react";
import {
  BlockStack,
  Button,
  Card,
  Divider,
  FormLayout,
  Layout,
  Page,
  Text,
  TextField,
  Toast,
  Frame,
  ColorPicker,
  InlineStack,
  Badge,
} from "@shopify/polaris";
import { useState, useCallback } from "react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const [settings, gmailAccounts] = await Promise.all([
    prisma.invoiceSettings.findUnique({ where: { shop: session.shop } }),
    prisma.staffGmailAccount.findMany({ orderBy: { email: "asc" } }),
  ]);

  return json({ settings, gmailAccounts, shop: session.shop });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "save-invoice-settings") {
    await prisma.invoiceSettings.upsert({
      where: { shop: session.shop },
      update: {
        businessName:       formData.get("businessName") as string,
        businessAddress:    formData.get("businessAddress") as string,
        businessPhone:      formData.get("businessPhone") as string,
        businessWebsite:    formData.get("businessWebsite") as string,
        logoUrl:            formData.get("logoUrl") as string,
        accentColor:        formData.get("accentColor") as string,
        invoicePrefix:      formData.get("invoicePrefix") as string,
        defaultPaymentTerms: formData.get("defaultPaymentTerms") as string,
        footerNote:         formData.get("footerNote") as string,
        showTax:            formData.get("showTax") === "true",
        showWeightUnit:     formData.get("showWeightUnit") === "true",
      },
      create: {
        shop:               session.shop,
        businessName:       formData.get("businessName") as string,
        businessAddress:    formData.get("businessAddress") as string,
        businessPhone:      formData.get("businessPhone") as string,
        businessWebsite:    formData.get("businessWebsite") as string,
        logoUrl:            formData.get("logoUrl") as string,
        accentColor:        formData.get("accentColor") as string || "#1a1a2e",
        invoicePrefix:      formData.get("invoicePrefix") as string || "INV-",
        defaultPaymentTerms: formData.get("defaultPaymentTerms") as string || "Due on receipt",
        footerNote:         formData.get("footerNote") as string,
        showTax:            true,
        showWeightUnit:     true,
      },
    });
    return json({ ok: true, message: "Settings saved." });
  }

  if (intent === "disconnect-gmail") {
    const accountId = formData.get("accountId") as string;
    await prisma.staffGmailAccount.delete({ where: { id: accountId } });
    return json({ ok: true, message: "Gmail account disconnected." });
  }

  return json({ ok: false, message: "Unknown action." });
};

export default function SettingsIndex() {
  const { settings, gmailAccounts, shop } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();

  const [toastActive, setToastActive] = useState(false);
  const [businessName, setBusinessName] = useState(settings?.businessName ?? "");
  const [businessAddress, setBusinessAddress] = useState(settings?.businessAddress ?? "");
  const [businessPhone, setBusinessPhone] = useState(settings?.businessPhone ?? "");
  const [businessWebsite, setBusinessWebsite] = useState(settings?.businessWebsite ?? "");
  const [logoUrl, setLogoUrl] = useState(settings?.logoUrl ?? "");
  const [accentColor, setAccentColor] = useState(settings?.accentColor ?? "#1a1a2e");
  const [invoicePrefix, setInvoicePrefix] = useState(settings?.invoicePrefix ?? "INV-");
  const [paymentTerms, setPaymentTerms] = useState(settings?.defaultPaymentTerms ?? "Due on receipt");
  const [footerNote, setFooterNote] = useState(settings?.footerNote ?? "");

  const handleSave = useCallback(() => {
    submit(
      {
        intent: "save-invoice-settings",
        businessName,
        businessAddress,
        businessPhone,
        businessWebsite,
        logoUrl,
        accentColor,
        invoicePrefix,
        defaultPaymentTerms: paymentTerms,
        footerNote,
        showTax: "true",
        showWeightUnit: "true",
      },
      { method: "post" }
    );
    setToastActive(true);
  }, [businessName, businessAddress, businessPhone, businessWebsite, logoUrl, accentColor, invoicePrefix, paymentTerms, footerNote, submit]);

  const toastMarkup = toastActive ? (
    <Toast content="Settings saved." onDismiss={() => setToastActive(false)} />
  ) : null;

  return (
    <Frame>
      <Page
        title="Settings"
        primaryAction={<Button variant="primary" onClick={handleSave}>Save</Button>}
      >
        {toastMarkup}
        <Layout>
          {/* Invoice Template Settings */}
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">Invoice Template</Text>
                <FormLayout>
                  <FormLayout.Group>
                    <TextField
                      label="Business Name"
                      value={businessName}
                      onChange={setBusinessName}
                      autoComplete="off"
                    />
                    <TextField
                      label="Invoice Number Prefix"
                      value={invoicePrefix}
                      onChange={setInvoicePrefix}
                      helpText="e.g. BON- → BON-1001"
                      autoComplete="off"
                    />
                  </FormLayout.Group>
                  <TextField
                    label="Business Address"
                    value={businessAddress}
                    onChange={setBusinessAddress}
                    multiline={3}
                    autoComplete="off"
                  />
                  <FormLayout.Group>
                    <TextField
                      label="Phone"
                      value={businessPhone}
                      onChange={setBusinessPhone}
                      autoComplete="off"
                    />
                    <TextField
                      label="Website"
                      value={businessWebsite}
                      onChange={setBusinessWebsite}
                      autoComplete="off"
                    />
                  </FormLayout.Group>
                  <TextField
                    label="Logo URL"
                    value={logoUrl}
                    onChange={setLogoUrl}
                    helpText="Full URL to your logo image (PNG/JPG, recommended 200×80px)"
                    autoComplete="off"
                  />
                  <TextField
                    label="Header Accent Color"
                    value={accentColor}
                    onChange={setAccentColor}
                    helpText="Hex color for the invoice header bar, e.g. #1a1a2e"
                    autoComplete="off"
                    prefix="#"
                    monospaced
                  />
                  <TextField
                    label="Default Payment Terms"
                    value={paymentTerms}
                    onChange={setPaymentTerms}
                    helpText="e.g. Net 30, Due on receipt"
                    autoComplete="off"
                  />
                  <TextField
                    label="Invoice Footer Note"
                    value={footerNote}
                    onChange={setFooterNote}
                    multiline={2}
                    helpText="Appears at the bottom of every invoice (e.g. thank you message)"
                    autoComplete="off"
                  />
                </FormLayout>
              </BlockStack>
            </Card>
          </Layout.Section>

          <Divider />

          {/* Gmail OAuth Accounts */}
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">Connected Email Accounts</Text>
                <Text as="p" variant="bodyMd" tone="subdued">
                  Connect Gmail accounts to send invoices from. Each staff member
                  can connect their own account.
                </Text>

                {gmailAccounts.length > 0 && (
                  <BlockStack gap="200">
                    {gmailAccounts.map((account) => (
                      <InlineStack key={account.id} align="space-between" blockAlign="center">
                        <InlineStack gap="200" blockAlign="center">
                          <Badge tone="success">Connected</Badge>
                          <Text as="span" variant="bodyMd">{account.email}</Text>
                          {account.displayName && (
                            <Text as="span" variant="bodySm" tone="subdued">
                              ({account.displayName})
                            </Text>
                          )}
                        </InlineStack>
                        <form method="post">
                          <input type="hidden" name="intent" value="disconnect-gmail" />
                          <input type="hidden" name="accountId" value={account.id} />
                          <Button submit size="slim" tone="critical" variant="plain">
                            Disconnect
                          </Button>
                        </form>
                      </InlineStack>
                    ))}
                  </BlockStack>
                )}

                <Button
                  url={`/auth/google?shop=${shop}`}
                  variant="secondary"
                >
                  + Connect Gmail Account
                </Button>
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>
      </Page>
    </Frame>
  );
}
