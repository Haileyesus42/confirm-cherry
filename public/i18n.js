// English and Amharic text. Amharic wording should be reviewed by a native speaker before real use.
export const TEXT = {
  en: {
    birr: 'birr', enterPin: 'Enter your PIN', wrongPin: 'Wrong PIN', logout: 'Log out', langBtn: 'አማርኛ',
    listening: 'Listening for payments', offline: 'Reconnecting…', counter: 'Counter',
    order: 'Order', clear: 'Clear', emptyCart: 'Tap items to start an order. Payments that arrive first are logged and can be tagged later.',
    earlier: 'Earlier today', total: 'Total', cash: 'Cash', showQr: 'Show QR to pay',
    scanToPay: 'Customer scans to pay', waitingConfirm: 'Waiting for confirmation…',
    demoPay: 'Demo: payment arrives', checkNow: 'Check again', paidCashInstead: 'Customer paid cash instead',
    cancelOrder: 'Cancel order (owner will see this)', cancelReason: 'Why is this order cancelled?', cancelConfirm: 'Cancel order', back: 'Back',
    paidVerified: 'Paid · Verified', paidCash: 'Paid · Cash', matchedAuto: 'matched automatically', recordedBy: 'Recorded by',
    checkedAtClosing: 'checked against the drawer at closing', nextCustomer: 'Next customer',
    sayPaid: (a) => `Paid, ${a} birr`, sayCash: (a) => `Cash, ${a} birr`,
    untaggedBanner: (n, a) => `${n} payment(s) with no items · ${a} birr`, tagItems: 'Add items',
    taggingFor: (a, who) => `Adding items to a ${a} birr payment${who ? ' from ' + who : ''}`, attach: 'Attach to payment', cancelTag: 'Stop',
    mustEqual: (a) => `Items must add up to exactly ${a} birr`, staticPay: 'Pay to this Telebirr number', otherPaid: (n, a) => `Order #${n} paid · ${a} birr`,
    statusAwaiting: 'Waiting', statusCash: 'Cash', statusCancelled: 'Cancelled', statusDigital: '✓ Paid',
    owner: 'Owner view', today: 'Today', live: 'Live', receivedSoFar: (n) => `Received so far · ${n} orders`,
    verifiedDigital: 'Digital (verified)', payments: 'payments', autoMatched: 'matched', cashEntered: 'Cash (entered)', sales: 'sales',
    attention: 'Needs your attention', open: 'open', nothingToReview: 'Nothing to review.',
    review: 'Review', reviewed: 'Reviewed', cashCount: 'Cash count at closing', countedPlaceholder: 'Cash in drawer, e.g. 1120',
    save: 'Save', counted: 'Counted', diff: 'Difference', topItems: 'Top items', sold: 'sold', byCashier: 'By cashier',
    ordersWord: 'orders', cancelledWord: 'cancelled', recent: 'Recent orders', report: 'Daily report', sendTelegram: 'Send to Telegram',
    sent: 'Sent', telegramOff: 'Telegram is not set up yet (see README).', day: 'Day', smsTrust: 'from SMS',
    tabToday: 'Today', tabProducts: 'Products', addProduct: 'Add product', editProduct: 'Edit product',
    productsHint: 'Changes show on cashier phones right away. Past sales keep the price they were sold at.',
    noProducts: 'No products yet.', hiddenLabel: 'hidden', moveUp: 'Move up', moveDown: 'Move down', edit: 'Edit', hide: 'Hide', show: 'Show',
    nameEn: 'Name (English)', nameAm: 'Name (Amharic)', priceBirr: 'Price (birr)',
    priceHistoryNote: 'A new price applies to new orders only.', saved: 'Saved', productsUpdated: 'Products updated',
    issue: {
      cancelled: (i) => `Cancelled order #${i.orderNo} · ${i.amt}`,
      unpaid: (i) => `Unpaid order #${i.orderNo} · ${i.amt}`,
      untagged: (i) => `Payment with no items · ${i.amt}`,
      underpaid: (i) => `Underpaid${i.orderNo ? ' for order #' + i.orderNo : ''} · ${i.amt}`,
      overpaid: (i) => `Overpaid${i.orderNo ? ' for order #' + i.orderNo : ''} · ${i.amt}`,
      paid_after_cancel: (i) => `Paid after cancel, order #${i.orderNo} · ${i.amt} (refund?)`,
      order_already_paid: (i) => `Double payment for order #${i.orderNo} · ${i.amt}`,
      unknown_tx_ref: (i) => `Payment with unknown reference · ${i.amt}`,
      wrong_currency: (i) => `Wrong currency · ${i.amt}`,
      cash_diff: (i) => `Cash drawer ${i.amount >= 0 ? '+' : '−'}${i.absAmt}`,
    },
  },
  am: {
    birr: 'ብር', enterPin: 'ፒንዎን ያስገቡ', wrongPin: 'የተሳሳተ ፒን', logout: 'ውጣ', langBtn: 'English',
    listening: 'ክፍያ በመጠባበቅ ላይ', offline: 'እንደገና በመገናኘት ላይ…', counter: 'ካውንተር',
    order: 'ትዕዛዝ', clear: 'አጽዳ', emptyCart: 'ትዕዛዝ ለመጀመር ዕቃዎችን ይንኩ። ቀድመው የሚመጡ ክፍያዎችም ይመዘገባሉ፤ ዕቃዎቹን በኋላ ማያያዝ ይቻላል።',
    earlier: 'የዛሬ ቀደምት ትዕዛዞች', total: 'ጠቅላላ', cash: 'ጥሬ ገንዘብ', showQr: 'ለክፍያ QR አሳይ',
    scanToPay: 'ደንበኛው ስካን አድርጎ ይከፍላል', waitingConfirm: 'ማረጋገጫ በመጠበቅ ላይ…',
    demoPay: 'ማሳያ፦ ክፍያ ደረሰ', checkNow: 'እንደገና አረጋግጥ', paidCashInstead: 'ደንበኛው በጥሬ ገንዘብ ከፈለ',
    cancelOrder: 'ትዕዛዝ ሰርዝ (ባለቤቱ ያየዋል)', cancelReason: 'ትዕዛዙ ለምን ተሰረዘ?', cancelConfirm: 'ሰርዝ', back: 'ተመለስ',
    paidVerified: 'ተከፍሏል · ተረጋግጧል', paidCash: 'ተከፍሏል · በጥሬ ገንዘብ', matchedAuto: 'በራስ-ሰር ተዛምዷል', recordedBy: 'የመዘገበው',
    checkedAtClosing: 'ሲዘጋ ከመሳቢያው ጋር ይመሳከራል', nextCustomer: 'ቀጣይ ደንበኛ',
    sayPaid: (a) => `${a} ብር ተከፍሏል`, sayCash: (a) => `በጥሬ ${a} ብር`,
    untaggedBanner: (n, a) => `ዕቃ ያልተያያዘላቸው ክፍያዎች፦ ${n} · ${a} ብር`, tagItems: 'ዕቃ አያይዝ',
    taggingFor: (a, who) => `ለ${a} ብር ክፍያ ዕቃዎችን በማያያዝ ላይ${who ? ' (' + who + ')' : ''}`, attach: 'ከክፍያው ጋር አያይዝ', cancelTag: 'አቁም',
    mustEqual: (a) => `የዕቃዎቹ ድምር በትክክል ${a} ብር መሆን አለበት`, staticPay: 'ወደዚህ የቴሌብር ቁጥር ይክፈሉ', otherPaid: (n, a) => `ትዕዛዝ #${n} ተከፍሏል · ${a} ብር`,
    statusAwaiting: 'በመጠበቅ ላይ', statusCash: 'ጥሬ ገንዘብ', statusCancelled: 'ተሰርዟል', statusDigital: '✓ ተከፍሏል',
    owner: 'የባለቤት እይታ', today: 'ዛሬ', live: 'ቀጥታ', receivedSoFar: (n) => `እስካሁን የገባ · ${n} ትዕዛዞች`,
    verifiedDigital: 'ዲጂታል (የተረጋገጠ)', payments: 'ክፍያዎች', autoMatched: 'የተዛመዱ', cashEntered: 'ጥሬ ገንዘብ (የተመዘገበ)', sales: 'ሽያጮች',
    attention: 'ትኩረት የሚፈልጉ', open: 'ያልታዩ', nothingToReview: 'የሚታይ ጉዳይ የለም።',
    review: 'ይመልከቱ', reviewed: 'ታይቷል', cashCount: 'ሲዘጋ የጥሬ ገንዘብ ቆጠራ', countedPlaceholder: 'በመሳቢያው ያለ ጥሬ ገንዘብ፣ ለምሳሌ 1120',
    save: 'አስቀምጥ', counted: 'የተቆጠረ', diff: 'ልዩነት', topItems: 'በብዛት የተሸጡ', sold: 'ተሸጧል', byCashier: 'በገንዘብ ተቀባይ',
    ordersWord: 'ትዕዛዞች', cancelledWord: 'የተሰረዘ', recent: 'የቅርብ ትዕዛዞች', report: 'የዕለቱ ሪፖርት', sendTelegram: 'ወደ ቴሌግራም ላክ',
    sent: 'ተልኳል', telegramOff: 'ቴሌግራም ገና አልተዘጋጀም (README ይመልከቱ)።', day: 'ቀን', smsTrust: 'ከኤስኤምኤስ',
    tabToday: 'ዛሬ', tabProducts: 'ዕቃዎች', addProduct: 'ዕቃ ጨምር', editProduct: 'ዕቃ አስተካክል',
    productsHint: 'ለውጦች ወዲያውኑ በገንዘብ ተቀባዮች ስልክ ላይ ይታያሉ። ያለፉ ሽያጮች በተሸጡበት ዋጋ ይቆያሉ።',
    noProducts: 'ገና ዕቃ የለም።', hiddenLabel: 'ተደብቋል', moveUp: 'ወደ ላይ', moveDown: 'ወደ ታች', edit: 'አስተካክል', hide: 'ደብቅ', show: 'አሳይ',
    nameEn: 'ስም (እንግሊዝኛ)', nameAm: 'ስም (አማርኛ)', priceBirr: 'ዋጋ (ብር)',
    priceHistoryNote: 'አዲሱ ዋጋ ለአዲስ ትዕዛዞች ብቻ ይሠራል።', saved: 'ተቀምጧል', productsUpdated: 'ዕቃዎች ተዘምነዋል',
    issue: {
      cancelled: (i) => `የተሰረዘ ትዕዛዝ #${i.orderNo} · ${i.amt}`,
      unpaid: (i) => `ያልተከፈለ ትዕዛዝ #${i.orderNo} · ${i.amt}`,
      untagged: (i) => `ዕቃ ያልተያያዘለት ክፍያ · ${i.amt}`,
      underpaid: (i) => `ያነሰ ክፍያ${i.orderNo ? ' (ትዕዛዝ #' + i.orderNo + ')' : ''} · ${i.amt}`,
      overpaid: (i) => `የበለጠ ክፍያ${i.orderNo ? ' (ትዕዛዝ #' + i.orderNo + ')' : ''} · ${i.amt}`,
      paid_after_cancel: (i) => `ከስረዛ በኋላ የተከፈለ፣ ትዕዛዝ #${i.orderNo} · ${i.amt} (ተመላሽ?)`,
      order_already_paid: (i) => `ድርብ ክፍያ፣ ትዕዛዝ #${i.orderNo} · ${i.amt}`,
      unknown_tx_ref: (i) => `ያልታወቀ ማጣቀሻ ያለው ክፍያ · ${i.amt}`,
      wrong_currency: (i) => `የተሳሳተ ምንዛሬ · ${i.amt}`,
      cash_diff: (i) => `የመሳቢያ ጥሬ ገንዘብ ${i.amount >= 0 ? '+' : '−'}${i.absAmt}`,
    },
  },
};

export function getLang() {
  return localStorage.getItem('lang') === 'en' ? 'en' : 'am';
}

export function setLang(l) {
  localStorage.setItem('lang', l);
  document.documentElement.lang = l;
}

export function t() {
  return TEXT[getLang()];
}
