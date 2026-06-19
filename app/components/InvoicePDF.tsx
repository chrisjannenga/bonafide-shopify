import {
  Document,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
} from "@react-pdf/renderer";
import { format } from "date-fns";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface InvoicePDFProps {
  order: {
    invoiceNumber: string | null;
    createdAt: string;
    notes: string | null;
    subtotal: string;
    taxRate: string;
    taxAmount: string;
    total: string;
    lineItems: {
      productName: string;
      variantName: string | null;
      weight: string;
      weightUnit: string;
      pricePerUnit: string;
      total: string;
    }[];
    customer: { name: string; email: string; phone: string | null } | null;
  };
  settings: {
    businessName: string;
    businessAddress: string;
    businessPhone: string;
    businessWebsite: string;
    logoUrl: string;
    accentColor: string;
    defaultPaymentTerms: string;
    footerNote: string;
    showTax: boolean;
    showWeightUnit: boolean;
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const fmtCurrency = (s: string) =>
  `$${parseFloat(s).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;

// ─── Styles ───────────────────────────────────────────────────────────────────

const createStyles = (accentColor: string) =>
  StyleSheet.create({
    page: { fontFamily: "Helvetica", fontSize: 9, color: "#1a1a1a", padding: 40 },
    headerBar: { backgroundColor: accentColor, padding: "14 20", marginBottom: 24, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    headerLeft: { flexDirection: "row", alignItems: "center", gap: 12 },
    logo: { height: 36, maxWidth: 120, objectFit: "contain" },
    headerBusinessName: { color: "#ffffff", fontSize: 14, fontFamily: "Helvetica-Bold" },
    headerRight: { alignItems: "flex-end" },
    invoiceTitle: { color: "#ffffff", fontSize: 18, fontFamily: "Helvetica-Bold", letterSpacing: 2 },
    invoiceNumber: { color: "#ffffff", fontSize: 10, marginTop: 2 },
    invoiceDate: { color: "rgba(255,255,255,0.85)", fontSize: 8, marginTop: 2 },
    fromToRow: { flexDirection: "row", marginBottom: 24, gap: 20 },
    fromToBox: { flex: 1 },
    sectionLabel: { fontSize: 7, fontFamily: "Helvetica-Bold", color: "#6d7175", textTransform: "uppercase", letterSpacing: 1, marginBottom: 5 },
    bodyText: { fontSize: 9, lineHeight: 1.6, color: "#1a1a1a" },
    bodyBold: { fontFamily: "Helvetica-Bold", fontSize: 9 },
    tableHeader: { flexDirection: "row", backgroundColor: "#f1f2f3", padding: "6 8", borderRadius: 2, marginBottom: 2 },
    tableHeaderCell: { fontFamily: "Helvetica-Bold", fontSize: 8, color: "#6d7175", textTransform: "uppercase", letterSpacing: 0.5 },
    tableRow: { flexDirection: "row", padding: "7 8", borderBottomWidth: 0.5, borderBottomColor: "#e1e3e5" },
    tableRowAlt: { backgroundColor: "#fafafa" },
    colProduct: { flex: 3 },
    colWeight: { flex: 1, textAlign: "right" },
    colUnit: { flex: 0.8, textAlign: "right" },
    colPrice: { flex: 1.2, textAlign: "right" },
    colTotal: { flex: 1.2, textAlign: "right" },
    totalsSection: { alignItems: "flex-end", marginTop: 16, paddingRight: 8 },
    totalRow: { flexDirection: "row", gap: 40, marginBottom: 4 },
    totalLabel: { fontSize: 9, color: "#6d7175", width: 80, textAlign: "right" },
    totalValue: { fontSize: 9, width: 70, textAlign: "right" },
    grandTotalRow: { flexDirection: "row", gap: 40, marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: "#1a1a1a" },
    grandTotalLabel: { fontSize: 11, fontFamily: "Helvetica-Bold", width: 80, textAlign: "right" },
    grandTotalValue: { fontSize: 11, fontFamily: "Helvetica-Bold", width: 70, textAlign: "right" },
    divider: { borderBottomWidth: 0.5, borderBottomColor: "#e1e3e5", marginVertical: 16 },
    footer: { marginTop: 24, paddingTop: 12, borderTopWidth: 0.5, borderTopColor: "#e1e3e5" },
    footerText: { fontSize: 8, color: "#6d7175", lineHeight: 1.5 },
    pageNumber: { position: "absolute", bottom: 20, right: 40, fontSize: 8, color: "#9e9e9e" },
    notesLabel: { fontSize: 7, fontFamily: "Helvetica-Bold", color: "#6d7175", textTransform: "uppercase", letterSpacing: 1, marginBottom: 3, marginTop: 12 },
  });

// ─── Component ────────────────────────────────────────────────────────────────

export function InvoicePDF({ order, settings }: InvoicePDFProps) {
  const styles = createStyles(settings.accentColor || "#1a1a2e");
  const invoiceDate = format(new Date(order.createdAt), "MMMM d, yyyy");
  const invoiceNum = order.invoiceNumber ?? "—";
  const taxRate = parseFloat(order.taxRate);

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {/* ── Header bar ────────────────────────────────────────── */}
        <View style={styles.headerBar}>
          <View style={styles.headerLeft}>
            {settings.logoUrl ? (
              <Image src={settings.logoUrl} style={styles.logo} />
            ) : null}
            {settings.businessName ? (
              <Text style={styles.headerBusinessName}>{settings.businessName}</Text>
            ) : null}
          </View>
          <View style={styles.headerRight}>
            <Text style={styles.invoiceTitle}>INVOICE</Text>
            <Text style={styles.invoiceNumber}>#{invoiceNum}</Text>
            <Text style={styles.invoiceDate}>{invoiceDate}</Text>
          </View>
        </View>

        {/* ── From / Bill To ────────────────────────────────────── */}
        <View style={styles.fromToRow}>
          <View style={styles.fromToBox}>
            <Text style={styles.sectionLabel}>From</Text>
            {settings.businessName ? (
              <Text style={styles.bodyBold}>{settings.businessName}</Text>
            ) : null}
            {settings.businessAddress ? (
              <Text style={styles.bodyText}>{settings.businessAddress}</Text>
            ) : null}
            {settings.businessPhone ? (
              <Text style={styles.bodyText}>{settings.businessPhone}</Text>
            ) : null}
            {settings.businessWebsite ? (
              <Text style={styles.bodyText}>{settings.businessWebsite}</Text>
            ) : null}
          </View>

          <View style={styles.fromToBox}>
            <Text style={styles.sectionLabel}>Bill To</Text>
            {order.customer ? (
              <>
                <Text style={styles.bodyBold}>{order.customer.name}</Text>
                <Text style={styles.bodyText}>{order.customer.email}</Text>
                {order.customer.phone ? (
                  <Text style={styles.bodyText}>{order.customer.phone}</Text>
                ) : null}
              </>
            ) : (
              <Text style={styles.bodyText}>—</Text>
            )}
          </View>

          <View style={styles.fromToBox}>
            <Text style={styles.sectionLabel}>Payment Terms</Text>
            <Text style={styles.bodyText}>{settings.defaultPaymentTerms || "Due on receipt"}</Text>
          </View>
        </View>

        {/* ── Line items table ──────────────────────────────────── */}
        <View style={styles.tableHeader}>
          <Text style={{ ...styles.tableHeaderCell, ...styles.colProduct }}>Product</Text>
          <Text style={{ ...styles.tableHeaderCell, ...styles.colWeight }}>Weight</Text>
          {settings.showWeightUnit ? (
            <Text style={{ ...styles.tableHeaderCell, ...styles.colUnit }}>Unit</Text>
          ) : null}
          <Text style={{ ...styles.tableHeaderCell, ...styles.colPrice }}>Price / Unit</Text>
          <Text style={{ ...styles.tableHeaderCell, ...styles.colTotal }}>Total</Text>
        </View>

        {order.lineItems.map((li, i) => (
          <View key={i} style={[styles.tableRow, i % 2 === 1 ? styles.tableRowAlt : {}]}>
            <View style={styles.colProduct}>
              <Text style={styles.bodyBold}>{li.productName}</Text>
              {li.variantName ? (
                <Text style={{ ...styles.bodyText, color: "#6d7175" }}>{li.variantName}</Text>
              ) : null}
            </View>
            <Text style={{ ...styles.bodyText, ...styles.colWeight }}>
              {parseFloat(li.weight).toFixed(2)}
            </Text>
            {settings.showWeightUnit ? (
              <Text style={{ ...styles.bodyText, ...styles.colUnit }}>{li.weightUnit}</Text>
            ) : null}
            <Text style={{ ...styles.bodyText, ...styles.colPrice }}>
              {fmtCurrency(li.pricePerUnit)}/{li.weightUnit.toLowerCase()}
            </Text>
            <Text style={{ ...styles.bodyBold, ...styles.colTotal }}>
              {fmtCurrency(li.total)}
            </Text>
          </View>
        ))}

        {/* ── Totals ────────────────────────────────────────────── */}
        <View style={styles.totalsSection}>
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>Subtotal</Text>
            <Text style={styles.totalValue}>{fmtCurrency(order.subtotal)}</Text>
          </View>
          {settings.showTax && taxRate > 0 ? (
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>Tax ({order.taxRate}%)</Text>
              <Text style={styles.totalValue}>{fmtCurrency(order.taxAmount)}</Text>
            </View>
          ) : null}
          <View style={styles.grandTotalRow}>
            <Text style={styles.grandTotalLabel}>Total</Text>
            <Text style={styles.grandTotalValue}>{fmtCurrency(order.total)}</Text>
          </View>
        </View>

        {/* ── Notes ─────────────────────────────────────────────── */}
        {order.notes ? (
          <>
            <Text style={styles.notesLabel}>Notes</Text>
            <Text style={styles.bodyText}>{order.notes}</Text>
          </>
        ) : null}

        {/* ── Footer ────────────────────────────────────────────── */}
        {settings.footerNote ? (
          <View style={styles.footer}>
            <Text style={styles.footerText}>{settings.footerNote}</Text>
          </View>
        ) : null}

        <Text
          style={styles.pageNumber}
          render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`}
          fixed
        />
      </Page>
    </Document>
  );
}
