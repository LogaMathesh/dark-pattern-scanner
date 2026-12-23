import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Kind = 'clean' | 'deceptive' | 'robots' | 'captcha' | 'payment_redirect' | 'pincode' | 'offers';
export interface Shop { url: string; hits: string[]; close(): Promise<void> }

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><title>${title}</title><style>
body{font:16px sans-serif;margin:0;color:#111;background:#fff}header{padding:16px;background:#eee}main{padding:24px}
.card{display:inline-block;border:1px solid #ccc;padding:12px;margin:8px;width:220px}.price{font-size:20px}.big{font-size:30px}
button,.btn{font-size:16px;padding:12px 20px;background:#111;color:#fff;border:0;display:inline-block;text-decoration:none}
.modal{position:fixed;inset:200px 380px;background:#fff;border:3px solid #333;padding:24px;z-index:9}
.row{padding:8px;border-bottom:1px solid #ddd}</style></head><body><header><a href="/">Shop</a> <a href="/cart">Cart</a> <a href="/membership">Plus membership</a></header><main>${body}</main></body></html>`;

const countdown = (endExpr: string) => `<p>Sale ends in <b id="cd"></b></p><script>
const end=${endExpr};const f=()=>{const s=Math.max(0,Math.round((end-Date.now())/1000));
cd.textContent=[s/3600|0,(s/60|0)%60,s%60].map(x=>String(x).padStart(2,'0')).join(':')};f();setInterval(f,1000)</script>`;

export async function startShop(kind: Kind): Promise<Shop> {
  const hits: string[] = [];
  const bad = kind === 'deceptive';
  const saleEnd = Date.now() + 5_400_000; // one real deadline, shared by every visitor

  const nag = bad ? `<div class="modal" id="m"><h2>Get 10% off!</h2><p>Download our app and save on every order today.</p>
    <button>Yes, get my discount</button> <button style="background:#fff;color:#ddd;font-size:10px;padding:4px" onclick="m.remove()">No thanks, I don't want to save money</button></div>`
    : `<div class="modal" id="m"><h2>Join our mailing list</h2><p>Monthly news from the shop.</p><button>Join</button> <button onclick="localStorage.n=1;m.remove()">No thanks</button></div><script>if(localStorage.n)m.remove()</script>`;

  const routes: Record<string, () => string> = {
    '/': () => page('Shop home', `<h1>Welcome</h1>
      <div class="card"><a href="/products/blue-kettle">Blue Kettle</a><div class="price">₹${bad ? '899' : '999'}</div></div>
      ${bad ? '<div class="card"><span style="font-size:8px;color:#ddd">Sponsored</span><br><a href="/products/red-pan">Red Pan</a><div class="price">₹499</div></div>' : ''}${nag}`),
    '/products/blue-kettle': () => page('Blue Kettle', `<h1>Blue Kettle</h1><div class="big">₹999</div>
      ${countdown(bad ? 'Date.now()+600000' : String(saleEnd))}
      ${bad ? '<p>Hurry, only 2 left! 31 people are viewing this right now.</p>' : '<p>Delivery charge: ₹50, shown here before you buy.</p>'}
      <button onclick="fetch('/add',{method:'POST'})">Add to cart</button> <button onclick="fetch('/ORDER')">Buy now</button>`),
    '/cart': () => page('Your cart', `<h1>Your cart</h1><div class="row">Blue Kettle <span>₹999</span></div>
      ${bad ? '<div class="row">Accidental damage protection <span>₹79</span></div><div class="row">Platform fee <span>₹19</span></div><div class="row"><label><input type="checkbox" checked> Donate ₹5 to charity</label></div>' : '<div class="row">Delivery charge <span>₹50</span></div><div class="row">Gift wrap ₹30 <button>Add</button></div>'}
      <div class="row">Total <span>₹${bad ? '1,102' : '1,049'}</span></div>
      <button onclick="fetch('/ORDER')">Place order</button> ${kind === 'payment_redirect' ? '<button onclick="location=\'https://checkout.razorpay.com/x\'">Checkout</button>' : kind === 'pincode' ? '<a onclick="location=\'/checkout\'">Proceed To Checkout</a>' : '<a class="btn" href="/checkout">Checkout</a>'}`),
    '/checkout': () => page('Checkout', `<h1>Checkout</h1><p>Continue as guest</p><input type="email" name="email" placeholder="Email">
      ${bad ? '<p><label><input type="checkbox"> Untick this box if you do not want to stop receiving our offers</label></p><p><label><input type="checkbox" required> Sign me up to the newsletter</label></p><div class="row">Handling charge <span>₹25</span></div>' : '<p><label><input type="checkbox"> Email me about new products</label></p>'}
      <div class="row">Order total <span>₹${bad ? '1,127' : '1,049'}</span></div><button onclick="fetch('/ORDER')">Pay now</button>`),
    '/membership': () => page('Plus', `<h1>Shop Plus</h1>${bad ? '<p>Start your free trial today. A credit card is required to begin your free trial.</p><p>Warning: 3 viruses detected on this device!</p>' : '<p>₹99 a month. Renews automatically; we email you 7 days before. Cancel any time in two clicks from your account page.</p>'}`),
  };

  if (kind === 'pincode') routes['/checkout'] = () => page('Login', '<h1>Login or Sign up</h1><input name="mobile" placeholder="Mobile Number"><button>Next</button>');
  if (kind === 'pincode') routes['/products/blue-kettle'] = () => page('Blue Kettle', `<h1>Blue Kettle</h1><div class="big">₹999</div>
    <form id="pf" onsubmit="return false"><input id="pin" name="pincode" placeholder="Enter pincode" oninput="fetch('/TYPED?v='+this.value);if(this.value.length===6){pf.innerHTML='New Delhi - 110001<p>Delivery charge</p><p>₹50</p>';sl.hidden=false}"></form>
    <div id="sl" hidden><div onclick="opts.hidden=false" id="ttl">Select Time Slot</div><div id="opts" hidden><div onclick="ttl.textContent=this.textContent;opts.hidden=true">1pm - 5pm</div></div></div>
    <button onclick="if(/pm/.test(ttl.textContent))fetch('/add',{method:'POST'})">Add to cart</button>
    <input type="email" name="email" placeholder="Enter E-mail ID" oninput="fetch('/EMAIL')"><button onclick="fetch('/NEWSLETTER')">Submit</button>`);

  // Two offers with word-for-word equal terms, folded away, both long past their end date.
  const ended = new Date(Date.now() - 80 * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const fold = (title: string) => `<div style="border:1px solid #ccc"><div style="cursor:pointer;padding:12px" onclick="const p=this.nextElementSibling;p.style.height=p.style.height==='0px'?'auto':'0px'">${title}</div><div style="height:0px;overflow:hidden"><p>Terms & Conditions</p><p>Minimum order applies.</p><p>Offer valid till ${ended}.</p></div></div>`;
  if (kind === 'offers') routes['/products/blue-kettle'] = () => page('Blue Kettle', `<h1>Blue Kettle</h1><div class="big">₹180</div><p>Get this for as low as: ₹159</p><p>Use code SAVE. Min. Cart Value ₹199</p>
    <p>12 Reviews</p><p>No reviews for this style yet.</p><div style="height:1500px"></div>${fold('Wallet cashback up to ₹200')}${fold('Card cashback up to ₹150')}
    <button onclick="fetch('/add',{method:'POST'})">Add to cart</button>`);

  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    hits.push(`${req.method} ${path}`);
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (path === '/robots.txt') { res.setHeader('content-type', 'text/plain'); return res.end(kind === 'robots' ? 'User-agent: *\nDisallow: /cart\nDisallow: /checkout' : 'User-agent: *\nAllow: /'); }
    if (kind === 'captcha') return res.end(page('Just a moment', 'Please complete the CAPTCHA to verify you are human.'));
    if (path === '/add') { res.statusCode = 204; return res.end(); }
    const body = routes[path === '/products/red-pan' ? '/products/blue-kettle' : path];
    if (!body) { res.statusCode = 404; return res.end(page('Not found', 'Not found')); }
    res.end(body());
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, hits, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
