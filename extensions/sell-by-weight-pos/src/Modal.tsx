// @ts-nocheck -- @remote-ui/react bundles React 17 types, causing incompatibility with workspace React 18 types
import {
  render,
  Screen,
  ScrollView,
  Text,
  Button,
  TextField,
  Stack,
  useExtensionApi,
  useCartSubscription,
} from "@shopify/retail-ui-extensions-react";
import { useState, useEffect, useRef } from "react";

interface ProductConfig {
  variantShopifyId: string;
  productName: string;
  variantName: string | null;
  pricePerUnit: string;
  unit: string;
}

declare const process: { env: { SHOPIFY_APP_URL?: string } };
const APP_URL =
  typeof process !== "undefined" ? process.env.SHOPIFY_APP_URL ?? "" : "";

function SellByWeightModal() {
  const { navigation, cart } = useExtensionApi<"pos.home.modal.render">();
  const cartState = useCartSubscription();

  const [products, setProducts] = useState<ProductConfig[]>([]);
  const [selectedVariantId, setSelectedVariantId] = useState("");
  const [weight, setWeight] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Track existing UUIDs so we can identify the newly added item
  const previousUuidsRef = useRef<Set<string>>(new Set());

  // Pending properties to apply after a custom sale is added
  const pendingPropsRef = useRef<Record<string, string> | null>(null);

  useEffect(() => {
    if (!APP_URL) return;
    fetch(`${APP_URL}/api/pos-products`)
      .then((r) => r.json())
      .then((data: ProductConfig[]) => {
        setProducts(data);
        if (data.length > 0) setSelectedVariantId(data[0].variantShopifyId);
      })
      .catch(() => setLoadError("Failed to load products. Check app connection."));
  }, []);

  // When cart changes, check for a newly added item and apply pending properties
  useEffect(() => {
    if (!pendingPropsRef.current || !cartState) return;
    const newItem = cartState.lineItems.find(
      (li) => !previousUuidsRef.current.has(li.uuid)
    );
    if (newItem) {
      const props = pendingPropsRef.current;
      pendingPropsRef.current = null;
      cart.addLineItemProperties(newItem.uuid, props).catch(() => {
        // Properties are best-effort; the item is already in cart
      });
      setIsAdding(false);
      navigation.dismiss();
    }
  }, [cartState, cart, navigation]);

  const selectedConfig = products.find(
    (p) => p.variantShopifyId === selectedVariantId
  );
  const weightNum = parseFloat(weight);
  const priceNum = selectedConfig ? parseFloat(selectedConfig.pricePerUnit) : 0;
  const total =
    !isNaN(weightNum) && weightNum > 0
      ? (weightNum * priceNum).toFixed(2)
      : "0.00";
  const canAdd = !!selectedVariantId && !isNaN(weightNum) && weightNum > 0;

  async function handleAddToCart() {
    if (!selectedConfig || !canAdd) return;
    setIsAdding(true);

    // Snapshot current UUIDs before adding
    previousUuidsRef.current = new Set(
      (cartState?.lineItems ?? []).map((li) => li.uuid)
    );

    // Store properties to apply after cart subscription fires
    pendingPropsRef.current = {
      _weight: weight,
      _weight_unit: selectedConfig.unit,
      _price_per_unit: selectedConfig.pricePerUnit,
    };

    const itemTitle = selectedConfig.variantName
      ? `${selectedConfig.productName} — ${selectedConfig.variantName} (${weight} ${selectedConfig.unit})`
      : `${selectedConfig.productName} (${weight} ${selectedConfig.unit})`;

    try {
      await cart.addCustomSale({
        title: itemTitle,
        price: total,
        quantity: 1,
        taxable: true,
      });
    } catch {
      pendingPropsRef.current = null;
      setIsAdding(false);
    }
  }

  if (loadError) {
    return (
      <Screen title="Sell by Weight">
        <ScrollView>
          <Text color="TextCritical">{loadError}</Text>
          <Button title="Close" kind="plain" onPress={() => navigation.dismiss()} />
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen title="Sell by Weight">
      <ScrollView>
        <Stack spacing="loose" direction="vertical">
          <Text variant="headingSmall">Select Product</Text>
          {products.length === 0 ? (
            <Text color="TextSubdued">Loading products…</Text>
          ) : (
            products.map((p) => (
              <Button
                key={p.variantShopifyId}
                title={
                  p.variantName ? `${p.productName} — ${p.variantName}` : p.productName
                }
                kind={
                  selectedVariantId === p.variantShopifyId ? "primary" : "plain"
                }
                onPress={() => setSelectedVariantId(p.variantShopifyId)}
              />
            ))
          )}

          <Text variant="headingSmall">Enter Weight</Text>
          <TextField
            label={`Weight (${selectedConfig?.unit.toLowerCase() ?? "lb"})`}
            value={weight}
            onChange={setWeight}
            keyboardType="decimal-pad"
            placeholder="0.00"
          />

          {canAdd && selectedConfig && (
            <>
              <Text variant="headingMedium">${total}</Text>
              <Text color="TextSubdued">
                {weight} {selectedConfig.unit} × ${selectedConfig.pricePerUnit}/
                {selectedConfig.unit}
              </Text>
            </>
          )}

          <Button
            title={isAdding ? "Adding…" : "Add to Cart"}
            kind="primary"
            isDisabled={!canAdd || isAdding}
            onPress={handleAddToCart}
          />
          <Button
            title="Cancel"
            kind="plain"
            onPress={() => navigation.dismiss()}
          />
        </Stack>
      </ScrollView>
    </Screen>
  );
}

render("pos.home.modal.render", () => <SellByWeightModal />);
