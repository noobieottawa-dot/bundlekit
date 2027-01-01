import { authenticate } from "../shopify.server";

function parseConfig(v) { try { return v ? JSON.parse(v) : {}; } catch { return {}; } }
const numId = (gid) => String(gid || "").split("/").pop();

export const loader = async ({ request }) => {
  const { admin } = await authenticate.public.appProxy(request);
  const url = new URL(request.url);
  const pack = url.searchParams.get("pack") || "";
  const gql = async (query, variables = {}) => {
    const r = await admin.graphql(query, { variables });
    const j = await r.json();
    if (j.errors?.length) throw new Error(j.errors.map(e => e.message).join(" "));
    return j.data;
  };
  const data = await gql(`#graphql
    query { discountNodes(first: 50) { nodes { id
      metafields(first: 20) { nodes { namespace key value } }
      discount { ... on DiscountAutomaticApp { title } } } } }`);
  let bundle = null;
  for (const node of data.discountNodes.nodes) {
    if (!node.discount?.title) continue;
    const mf = node.metafields.nodes.find(m => m.key === "config" && m.namespace.endsWith("--bundle"));
    const config = parseConfig(mf?.value);
    if (!Array.isArray(config.productIds) || !config.productIds.length) continue;
    const id = numId(node.id);
    if (!pack || pack === id || pack.toLowerCase() === node.discount.title.toLowerCase()) {
      bundle = { id, title: node.discount.title, config };
      if (pack) break;
    }
  }
  if (!bundle) return new Response("<h1>Bundle not found</h1>", { headers: { "Content-Type": "text/html" } });
  const ids = [...new Set([...(bundle.config.productIds || []), ...(bundle.config.giftProductIds || [])])];
  const pdata = await gql(`#graphql
    query($ids: [ID!]!) { nodes(ids: $ids) { ... on Product {
      id title handle featuredImage { url }
      variants(first: 50) { nodes { id title price availableForSale } } } } }`, { ids });
  const products = {};
  for (const p of pdata.nodes || []) if (p) products[p.id] = {
    id: p.id, title: p.title, handle: p.handle, image: p.featuredImage?.url || "",
    variants: (p.variants?.nodes || []).map(v => ({ id: numId(v.id), title: v.title, price: Number(v.price), available: v.availableForSale }))
  };
  const payload = JSON.stringify({ bundle, products }).replace(/</g, "\\u003c");
  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${bundle.title}</title>
<style>body{font-family:Arial,sans-serif;max-width:760px;margin:24px auto;padding:16px;color:#111}
.card{display:flex;gap:14px;border:1px solid #e9e5ff;border-radius:14px;padding:14px;margin:12px 0;align-items:center}
.card img{width:84px;height:84px;object-fit:cover;border-radius:10px;background:#f3f0ff}
select{padding:8px;border-radius:8px;max-width:100%}button{background:#7c3aed;color:#fff;border:0;border-radius:10px;padding:14px 22px;font-weight:700;cursor:pointer;width:100%}
button:disabled{background:#bbb}.old{text-decoration:line-through;color:#777}.price{font-size:22px;font-weight:800}
label{display:block;margin:10px 0}</style></head><body>
<h1>${bundle.title}</h1><div id="app"></div><p class="price" id="total"></p>
<button id="add">Add bundle to cart</button><p id="msg"></p>
<script>
const D=${payload}; const c=D.bundle.config; const type=c.bundleType||"fixed";
const money=n=>"$"+n.toFixed(2);
function card(pid,kind){
  const p=D.products[pid]; if(!p) return "";
  const opts=p.variants.map(v=>'<option value="'+v.id+'" data-price="'+v.price+'" '+(v.available?"":"disabled")+'>'+v.title+" - "+money(v.price)+"</option>").join("");
  const check=type==="mix_match"?'<input type="checkbox" class="pick" value="'+pid+'"> ':"";
  return '<div class="card" data-kind="'+kind+'" data-pid="'+pid+'">'+(p.image?'<img src="'+p.image+'">':"")+
  '<div>'+check+"<strong>"+p.title+'</strong><br><select class="variant">'+opts+"</select></div></div>";
}
let h="";
if(type==="quantity"){
  h+=card(c.productIds[0],"main");
  h+=(c.tiers||[]).map((t,i)=>'<label><input type="radio" name="tier" value="'+i+'" '+(i===0?"checked":"")+"> Buy "+t.quantity+"</label>").join("");
}else if(type==="buy_x_get_y"){
  h+="<h3>Buy "+(c.buyQuantity||1)+"</h3>"+c.productIds.map(id=>card(id,"buy")).join("");
  h+="<h3>Get "+(c.getQuantity||1)+" gift</h3>"+(c.giftProductIds||[]).map(id=>card(id,"gift")).join("");
}else{
  if(type==="mix_match") h+="<p>Choose "+(c.minItems||2)+" products</p>";
  h+=c.productIds.map(id=>card(id,"main")).join("");
}
document.getElementById("app").innerHTML=h;
function chosen(){
  const items=[];
  document.querySelectorAll(".card").forEach(el=>{
    if(type==="mix_match" && !el.querySelector(".pick").checked) return;
    const sel=el.querySelector(".variant"); if(!sel||!sel.value) return;
    let qty=1;
    if(type==="quantity") qty=Number((c.tiers||[])[Number(document.querySelector('input[name=tier]:checked')?.value||0)]?.quantity||1);
    if(type==="buy_x_get_y") qty=el.dataset.kind==="gift"?Number(c.getQuantity||1):((c.productIds||[]).length>1?1:Number(c.buyQuantity||1));
    items.push({id:Number(sel.value),quantity:qty,price:Number(sel.selectedOptions[0].dataset.price),kind:el.dataset.kind});
  });
  return items;
}
function refresh(){
  const items=chosen(); const raw=items.reduce((s,i)=>s+i.price*i.quantity,0);
  let final=raw;
  if(type==="quantity"){const qty=items[0]?.quantity||1;const unit=qty?raw/qty:0;final=Math.min(...(c.tiers||[]).filter(x=>Number(x.quantity)<=qty).map(x=>x.discountType==="fixed_price"?Number(x.percentage)+(qty-Number(x.quantity))*unit:x.discountType==="fixed_amount"?Math.max(0,raw-Number(x.percentage)):raw*(1-Number(x.percentage||0)/100)),raw);}else if(type==="buy_x_get_y"){
    const gift=items.filter(i=>i.kind==="gift").reduce((s,i)=>s+i.price*i.quantity,0);
    final=c.giftDiscountType==="fixed_price"?raw-gift+Number(c.percentage||0)*Number(c.getQuantity||1):c.giftDiscountType==="fixed_amount"?raw-Math.min(gift,Number(c.percentage||0)*Number(c.getQuantity||1)):raw-gift*Number(c.percentage??100)/100;
  }else if(c.discountType==="fixed_price"||Number(c.percentage)>100)final=Number(c.percentage);else if(c.discountType==="fixed_amount")final=Math.max(0,raw-Number(c.percentage||0));else final=raw*(1-Number(c.percentage||0)/100);
  document.getElementById("total").innerHTML=(type==="mix_match"&&items.length!==Number(c.minItems||2))?"Choose "+Number(c.minItems||2)+" products ("+items.length+"/"+Number(c.minItems||2)+")":'<span class="old">'+money(raw)+"</span> "+money(final);
  const ok=type!=="mix_match"||items.length===Number(c.minItems||2);
  document.getElementById("add").disabled=!ok||!items.length;
}
document.addEventListener("change",refresh); window.addEventListener("pageshow",refresh); refresh();
document.getElementById("add").onclick=async()=>{
  const btn=document.getElementById("add"); btn.disabled=true;
  const items=chosen().map(i=>({id:i.id,quantity:i.quantity,properties:{_bundlekit:D.bundle.title}}));
  const r=await fetch("/cart/add.js",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({items})});
  if(r.ok) location.href="/cart";
  else{document.getElementById("msg").textContent="Could not add bundle.";btn.disabled=false;}
};
</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html" } });
};