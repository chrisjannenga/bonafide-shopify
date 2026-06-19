import type { LoaderFunctionArgs } from "@remix-run/node";
import { renderToBuffer } from "@react-pdf/renderer";
import React from "react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { InvoicePDF } from "../components/InvoicePDF";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const { orderId } = params;

  const [order, settings] = await Promise.all([
    prisma.weightOrder.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        lineItems: { orderBy: { createdAt: "asc" } },
      },
    }),
    prisma.invoiceSettings.findUnique({ where: { shop: session.shop } }),
  ]);

  if (!order) {
    throw new Response("Order not found", { status: 404 });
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
    customer: order.customer
      ? {
          name: order.customer.name,
          email: order.customer.email,
          phone: order.customer.phone ?? null,
        }
      : null,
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

  const filename = `invoice-${order.invoiceNumber ?? order.id.slice(-6).toUpperCase()}.pdf`;

  return new Response(new Uint8Array(pdfBuffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${filename}"`,
      "Content-Length": String(pdfBuffer.length),
    },
  });
};
