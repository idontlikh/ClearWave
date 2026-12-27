export default async function handler(req, res) {
  const GAS_URL = process.env.GAS_WEBAPP_URL;
  if (!GAS_URL) {
    return res.status(200).json({ success: false, fallback: true, error: 'GAS_WEBAPP_URL not set.' });
  }
  try {
    const isPost = req.method === 'POST';
    const r = await fetch(GAS_URL, {
      method: isPost ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: isPost ? JSON.stringify(req.body) : undefined,
      redirect: 'follow'
    });
    const data = await r.json();
    return res.status(200).json(data);
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}
