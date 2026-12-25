const SUPABASE_URL = "https://zpcjudbztnspdtpsebfk.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_P_zvTwb7QXZmVMsYwfke-g_5mbM0yoj";
async function payRazorpay(orderRowId, customer) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/create-razorpay-order`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ orderId: orderRowId }),
  });
  const { orderId, amount, keyId, error } = await res.json();
  if (error) { alert(error); return false; }

  return new Promise((resolve) => {
    const rzp = new Razorpay({
      key: keyId,
      amount,
      currency: "INR",
      name: "Sternes Store",
      order_id: orderId,
      prefill: { name: customer.name, email: customer.email, contact: customer.phone },
      theme: { color: "#0f2a24" },
      modal: { ondismiss: () => resolve(false) },
      handler: async (response) => {
        const v = await fetch(`${SUPABASE_URL}/functions/v1/verify-razorpay-payment`, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
          body: JSON.stringify(response),
        });
        const { valid } = await v.json();
        resolve(valid === true);
      },
    });
    rzp.open();
  });
}
window.payRazorpay = payRazorpay;