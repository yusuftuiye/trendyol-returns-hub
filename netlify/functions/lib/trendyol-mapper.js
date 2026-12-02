const CLAIM_PAGE_SIZE = 50;

function normalizeImageUrl(value) {
  const url = String(value || "").trim();
  if (!url) return "";
  if (/^https:\/\//i.test(url)) return url;
  if (/^http:\/\//i.test(url)) return url.replace(/^http:/i, "https:");
  if (url.startsWith("//")) return `https:${url}`;
  return `https://cdn.dsmcdn.com/${url.replace(/^\/+/, "")}`;
}

function mapTrendyolStatus(value) {
  const status = String(value || "").replace(/[\s_-]/g, "").toUpperCase();
  if (status === "ACCEPTED") return "APPROVED";
  if (status === "REJECTED") return "REJECTED";
  if (status === "CANCELLED") return "CANCELLED";
  if (status === "CREATED") return "NEW";
  if (status) return "IN_PROGRESS";
  return "NEW";
}

function getAttributeValue(attributes, names) {
  const acceptedNames = new Set(names.map((name) => name.toLowerCase()));
  const attribute = (attributes || []).find((item) =>
    acceptedNames.has(String(item.attributeName || "").trim().toLowerCase())
  );
  return String(attribute?.attributeValue || "").trim();
}

function mapApprovedProductPages(pages, requestedBarcodes) {
  const requested = new Set(requestedBarcodes.map((barcode) => String(barcode)));
  const products = new Map();

  for (const page of pages) {
    for (const content of page.content || []) {
      const brand = typeof content.brand === "string" ? content.brand : content.brand?.name || "";
      const productColor = getAttributeValue(content.attributes, ["Renk", "Color"]);
      const imageUrl = normalizeImageUrl(content.images?.[0]?.url);

      for (const variant of content.variants || []) {
        const barcode = String(variant.barcode || "").trim();
        if (!barcode || !requested.has(barcode)) continue;

        products.set(barcode, {
          barcode,
          title: content.title || "",
          brand,
          stockCode: variant.stockCode || "",
          productColor: productColor || getAttributeValue(variant.attributes, ["Renk", "Color"]),
          productSize: getAttributeValue(variant.attributes, ["Beden", "Size"]),
          trendyolQuantity: Number(variant.stock?.quantity ?? 0),
          imageUrl
        });
      }
    }
  }

  return products;
}

function toIsoDate(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const numericValue = Number(value);
  const date = Number.isFinite(numericValue) && numericValue > 0
    ? new Date(numericValue)
    : new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

function getClaimTimestamp(claim) {
  const value = claim.claimDate ?? claim.orderDate ?? claim.lastModifiedDate;
  if (value === undefined || value === null || value === "") return 0;
  const numericValue = Number(value);
  if (Number.isFinite(numericValue)) return numericValue;
  const parsedValue = Date.parse(value);
  return Number.isFinite(parsedValue) ? parsedValue : 0;
}

function getClaimPageNumbers(payload) {
  const totalPages = Number(payload.totalPages);
  const totalElements = Number(payload.totalElements);
  const pageSize = Number(payload.size) || CLAIM_PAGE_SIZE;
  const pageCount = Number.isFinite(totalPages) && totalPages > 0
    ? Math.ceil(totalPages)
    : Number.isFinite(totalElements) && totalElements > 0
      ? Math.ceil(totalElements / pageSize)
      : 1;

  return Array.from({ length: pageCount }, (_, index) => index);
}

function sortClaimPackages(payload) {
  return [...(payload.content || [])]
    .sort((a, b) => getClaimTimestamp(b) - getClaimTimestamp(a));
}

function shouldAlertForNewClaim(claimDate, lastSyncAt, now = Date.now()) {
  const claimTimestamp = Date.parse(claimDate || "");
  if (!Number.isFinite(claimTimestamp)) return false;

  const lastSyncTimestamp = Date.parse(lastSyncAt || "");
  if (Number.isFinite(lastSyncTimestamp) && lastSyncTimestamp > 0) {
    return claimTimestamp > lastSyncTimestamp;
  }

  return claimTimestamp >= now - 24 * 60 * 60 * 1000;
}

function safeDocumentPart(value) {
  return String(value || "").replace(/[^a-zA-Z0-9_-]/g, "_");
}

function mapClaimsResponse(payload, store, productVariants, nowIso = new Date().toISOString()) {
  const claims = sortClaimPackages(payload);
  const returnItems = [];

  claims.forEach((claim) => {
    const claimId = String(claim.claimId || claim.id || "");
    if (!claimId) return;
    const orderNumber = String(claim.orderNumber || "");

    (claim.items || []).forEach((orderLineItem, lineIndex) => {
      const orderLine = orderLineItem.orderLine || {};
      const claimItems = Array.isArray(orderLineItem.claimItems) && orderLineItem.claimItems.length
        ? orderLineItem.claimItems
        : (orderLineItem.claimItemStatus ? [orderLineItem] : []);
      const barcode = String(orderLine.barcode || "").trim() || "UNKNOWN";
      const product = productVariants.get(barcode) || {};

      claimItems.forEach((claimItem, claimItemIndex) => {
        const claimLineId = String(
          claimItem.id
          || `${claimItem.orderLineItemId || orderLine.id || lineIndex}-${claimItemIndex}`
        );
        const rawStatus = String(claimItem.claimItemStatus?.name || orderLineItem.claimItemStatus?.name || "");
        const id = `trendyol_${safeDocumentPart(claimId)}_${safeDocumentPart(claimLineId)}`;

        returnItems.push({
          id,
          source: "TRENDYOL_API",
          storeId: store.id,
          storeName: store.storeName,
          claimId,
          claimLineId,
          orderNumber,
          orderDate: toIsoDate(claim.orderDate, ""),
          claimDate: toIsoDate(claim.claimDate, ""),
          productName: orderLine.productName || product.title || "Trendyol Product",
          barcode,
          merchantSku: String(orderLine.merchantSku || ""),
          stockCode: product.stockCode || String(orderLine.merchantSku || ""),
          productColor: String(orderLine.productColor || product.productColor || ""),
          productSize: String(orderLine.productSize || product.productSize || ""),
          brand: product.brand || "",
          reason: claimItem.customerClaimItemReason?.name
            || claimItem.trendyolClaimItemReason?.name
            || orderLineItem.claimReason?.name
            || "Unspecified",
          status: mapTrendyolStatus(rawStatus),
          trendyolStatus: rawStatus,
          acceptedBySeller: claimItem.acceptedBySeller === true,
          autoAccepted: claimItem.autoAccepted === true,
          acceptDetail: String(claimItem.acceptDetail || ""),
          physicallyReceived: rawStatus.replace(/[\s_-]/g, "").toUpperCase() === "WAITINGINACTION",
          photoUrl: product.imageUrl || "",
          isRepeatClaim: false,
          previousClaimId: null,
          deadlineAt: null,
          createdAt: toIsoDate(claim.claimDate, toIsoDate(claim.orderDate, nowIso)),
          updatedAt: nowIso
        });
      });
    });

  });

  return returnItems;
}

module.exports = {
  CLAIM_PAGE_SIZE,
  getClaimPageNumbers,
  sortClaimPackages,
  shouldAlertForNewClaim,
  mapApprovedProductPages,
  mapClaimsResponse,
  mapTrendyolStatus,
  normalizeImageUrl
};
