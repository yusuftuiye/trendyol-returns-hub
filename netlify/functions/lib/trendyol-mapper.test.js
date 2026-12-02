const assert = require("node:assert/strict");
const test = require("node:test");
const {
  mapApprovedProductPages,
  mapClaimsResponse,
  CLAIM_PAGE_SIZE,
  getClaimPageNumbers,
  sortClaimPackages,
  shouldAlertForNewClaim,
  mapTrendyolStatus
} = require("./trendyol-mapper");

test("maps each nested Trendyol claim item to its own variant return", () => {
  const claim = {
    id: "claim-1",
    orderNumber: "11193103301",
    orderDate: 1777745820000,
    claimDate: 1777809600000,
    lastModifiedDate: 1777809600000,
    items: [{
      orderLine: {
        id: 12,
        productName: "Oversize shirt",
        barcode: "shirt-green-l",
        merchantSku: "merchantSku",
        productColor: "Green",
        productSize: "L/XL"
      },
      claimItems: [
        {
          id: "line-1",
          customerClaimItemReason: { name: "Other" },
          claimItemStatus: { name: "Accepted" }
        },
        {
          id: "line-2",
          customerClaimItemReason: { name: "Wrong size" },
          claimItemStatus: { name: "Rejected" }
        }
      ]
    }]
  };
  const products = new Map([["shirt-green-l", {
    imageUrl: "https://cdn.example.test/shirt.jpg",
    stockCode: "variant-l",
    brand: "Example"
  }]]);

  const items = mapClaimsResponse({ content: [claim] }, { id: "istanbul", storeName: "Istanbul" }, products, "2026-12-02T00:00:00.000Z");

  assert.equal(items.length, 2);
  assert.notEqual(items[0].id, items[1].id);
  assert.equal(items[0].claimId, items[1].claimId);
  assert.equal(items[0].status, "APPROVED");
  assert.equal(items[1].status, "REJECTED");
  assert.equal(items[0].productColor, "Green");
  assert.equal(items[0].productSize, "L/XL");
  assert.equal(items[0].stockCode, "variant-l");
  assert.equal(items[0].photoUrl, "https://cdn.example.test/shirt.jpg");
  assert.equal(items[0].physicallyReceived, false);
});

test("imports all 748 claim packages and maps their item lines", () => {
  const content = Array.from({ length: 748 }, (_, index) => ({
    id: `claim-${index}`,
    orderNumber: String(index),
    claimDate: index,
    items: [{
      orderLine: { id: index, barcode: `barcode-${index}` },
      claimItems: [{ id: `line-${index}`, claimItemStatus: { name: "Created" } }]
    }]
  }));

  const items = mapClaimsResponse({ content }, { id: "store", storeName: "Store" }, new Map());

  assert.equal(items.length, 748);
  assert.equal(items[0].claimId, "claim-747");
  assert.equal(items.some((item) => item.claimId === "claim-0"), true);
});

test("requests every claims page and orders returns by claim date", () => {
  const oldClaim = {
    id: "old",
    claimDate: 100,
    lastModifiedDate: 1000
  };
  const recentClaim = {
    id: "recent",
    claimDate: 900,
    lastModifiedDate: 200
  };

  assert.equal(CLAIM_PAGE_SIZE, 50);
  assert.deepEqual(getClaimPageNumbers({ totalPages: 3 }), [0, 1, 2]);
  assert.equal(getClaimPageNumbers({ totalElements: 748, size: 50 }).length, 15);
  assert.deepEqual(getClaimPageNumbers({ totalPages: 1 }), [0]);
  assert.equal(sortClaimPackages({ content: [oldClaim, recentClaim] })[0].id, "recent");
});

test("avoids alerts for historical backfill claims", () => {
  const now = Date.parse("2026-12-02T00:00:00.000Z");
  const lastSyncAt = "2026-12-01T23:00:00.000Z";

  assert.equal(shouldAlertForNewClaim("2026-04-01T00:00:00.000Z", lastSyncAt, now), false);
  assert.equal(shouldAlertForNewClaim("2026-12-01T23:30:00.000Z", lastSyncAt, now), true);
  assert.equal(shouldAlertForNewClaim("2026-04-01T00:00:00.000Z", "", now), false);
  assert.equal(shouldAlertForNewClaim("2026-12-01T23:30:00.000Z", "", now), true);
});

test("maps approved product variants, size, color, stock and image", () => {
  const products = mapApprovedProductPages([{
    content: [{
      title: "Oversize shirt",
      brand: { name: "Example" },
      images: [{ url: "/media/shirt.jpg" }],
      attributes: [{ attributeName: "Renk", attributeValue: "Green" }],
      variants: [{
        barcode: "shirt-green-l",
        stockCode: "variant-l",
        stock: { quantity: 3 },
        attributes: [{ attributeName: "Beden", attributeValue: "L/XL" }]
      }]
    }]
  }], ["shirt-green-l", "not-requested"]);
  const product = products.get("shirt-green-l");

  assert.equal(products.size, 1);
  assert.equal(product.title, "Oversize shirt");
  assert.equal(product.brand, "Example");
  assert.equal(product.productColor, "Green");
  assert.equal(product.productSize, "L/XL");
  assert.equal(product.trendyolQuantity, 3);
  assert.equal(product.imageUrl, "https://cdn.dsmcdn.com/media/shirt.jpg");
});

test("maps Trendyol return statuses without treating receipt as acceptance", () => {
  assert.equal(mapTrendyolStatus("Created"), "NEW");
  assert.equal(mapTrendyolStatus("WaitingInAction"), "IN_PROGRESS");
  assert.equal(mapTrendyolStatus("Accepted"), "APPROVED");
  assert.equal(mapTrendyolStatus("Rejected"), "REJECTED");
  assert.equal(mapTrendyolStatus("Cancelled"), "CANCELLED");
});

test("marks only WaitingInAction as physically received", () => {
  const [item] = mapClaimsResponse({
    content: [{
      id: "claim-received",
      items: [{
        orderLine: { id: 1, barcode: "barcode-1" },
        claimItems: [{
          id: "line-received",
          claimItemStatus: { name: "WaitingInAction" }
        }]
      }]
    }]
  }, { id: "store", storeName: "Store" }, new Map());

  assert.equal(item.status, "IN_PROGRESS");
  assert.equal(item.physicallyReceived, true);
});

