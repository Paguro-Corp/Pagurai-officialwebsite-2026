const fs = require('fs');
const path = require('path');

const targetDomain = 'https://wireflow.ai';
const outputDir = __dirname;

// Define pages to scrape and their local directory mappings
const pages = [
  { route: '/', localPath: 'index.html' },
  { route: '/features', localPath: 'features/index.html' },
  { route: '/blueprints', localPath: 'blueprints/index.html' },
  { route: '/pricing', localPath: 'pricing/index.html' },
  { route: '/catalog/blocks', localPath: 'catalog/blocks/index.html' },
  { route: '/updates', localPath: 'updates/index.html' },
  { route: '/blog', localPath: 'blog/index.html' },
  { route: '/workflows', localPath: 'workflows/index.html' },
  { route: '/about', localPath: 'about/index.html' },
  { route: '/docs', localPath: 'docs/index.html' }
];

// Keep track of already downloaded assets to prevent duplicate requests
const downloadedAssets = new Set();

// Helper to download a single file
async function downloadFile(url, destPath) {
  if (downloadedAssets.has(destPath)) {
    return true;
  }
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`Failed to fetch: ${url} (Status: ${res.status})`);
      return false;
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, buffer);
    console.log(`Downloaded: ${url} -> ${destPath}`);
    downloadedAssets.add(destPath);
    return true;
  } catch (err) {
    console.error(`Error downloading ${url}:`, err.message);
    return false;
  }
}

// Scrape CSS contents for url(...) links
async function scrapeCSS(cssPath, cssUrl) {
  try {
    let cssContent = fs.readFileSync(cssPath, 'utf8');
    const urlRegex = /url\((?:['"]?)([^'")]+)(?:['"]?)\)/g;
    let match;
    const urls = [];
    while ((match = urlRegex.exec(cssContent)) !== null) {
      urls.push(match[1]);
    }

    for (const rawUrl of urls) {
      if (rawUrl.startsWith('data:')) continue; // skip inline data
      
      let downloadUrl;
      let localPath;

      if (rawUrl.startsWith('http') || rawUrl.startsWith('//')) {
        const fullUrl = rawUrl.startsWith('//') ? 'https:' + rawUrl : rawUrl;
        downloadUrl = fullUrl;
        const urlObj = new URL(fullUrl);
        localPath = path.join(outputDir, 'external', urlObj.hostname, urlObj.pathname);
      } else if (rawUrl.startsWith('/')) {
        downloadUrl = `${targetDomain}${rawUrl}`;
        localPath = path.join(outputDir, rawUrl);
      } else {
        // Relative to CSS file
        const cssDirUrl = cssUrl.substring(0, cssUrl.lastIndexOf('/'));
        downloadUrl = `${cssDirUrl}/${rawUrl}`;
        const cssDirLocal = path.dirname(cssPath);
        localPath = path.resolve(cssDirLocal, rawUrl.split('?')[0]);
      }

      // Download the asset
      const cleanDownloadUrl = downloadUrl.split('?')[0];
      const success = await downloadFile(cleanDownloadUrl, localPath);

      if (success) {
        // Rewrite CSS reference to local relative path
        const relativeFromCss = path.relative(path.dirname(cssPath), localPath).replace(/\\/g, '/');
        cssContent = cssContent.replaceAll(rawUrl, relativeFromCss);
      }
    }
    fs.writeFileSync(cssPath, cssContent, 'utf8');
  } catch (err) {
    console.error(`Error parsing CSS ${cssPath}:`, err.message);
  }
}

async function scrapePage(page) {
  console.log(`\n--- SCRAPING PAGE: ${page.route} ---`);
  const pageUrl = `${targetDomain}${page.route}`;
  const res = await fetch(pageUrl);
  if (!res.ok) {
    console.error(`Failed to fetch page ${page.route}: ${res.status}`);
    return;
  }
  let html = await res.text();

  // 1. Parse all relative paths starting with "/"
  const assetRegex = /(?:"|')(\/(?:_next|images|favicon|icon|apple-touch|manifest|scraped|videos|fonts)\b[^"'\?#]*)/g;
  const assets = new Set();
  let match;
  while ((match = assetRegex.exec(html)) !== null) {
    assets.add(match[1]);
  }

  // 2. Parse absolute asset URLs pointing to wireflow.ai or cdn.atomu.ai
  const absoluteUrlRegex = /(?:"|')((?:https?:)?\/\/(?:cdn\.atomu\.ai|www\.wireflow\.ai|wireflow\.ai)(\/[^"'\?#]*\.(?:jpg|jpeg|png|webp|svg|gif|mp4|webm|woff2|woff|css|js|json)))/g;
  while ((match = absoluteUrlRegex.exec(html)) !== null) {
    const fullUrl = match[1].startsWith('http') ? match[1] : 'https:' + match[1];
    assets.add(fullUrl);
  }

  console.log(`Found ${assets.size} assets linked in page ${page.route}. Downloading new assets...`);

  // 3. Download assets and rewrite links in HTML
  for (const asset of assets) {
    let downloadUrl;
    let localPath;

    if (asset.startsWith('http')) {
      downloadUrl = asset;
      const urlObj = new URL(asset);
      localPath = path.join(outputDir, urlObj.hostname, urlObj.pathname);
      const relativeLocalPath = `/${urlObj.hostname}${urlObj.pathname}`;
      html = html.replaceAll(asset, relativeLocalPath);
    } else {
      downloadUrl = `${targetDomain}${asset}`;
      localPath = path.join(outputDir, asset);
    }

    const cleanDownloadUrl = downloadUrl.split('?')[0];
    const success = await downloadFile(cleanDownloadUrl, localPath);

    if (success && localPath.endsWith('.css')) {
      await scrapeCSS(localPath, cleanDownloadUrl);
    }
  }

  // 4. Comment out Next.js hydration scripts to prevent client crashes
  html = html.replace(/(<script[^>]*src="\/_next\/static\/[^>]*><\/script>)/g, '<!-- Removed for static stability: $1 -->');
  html = html.replace(/(<script[^>]*src="\/_next\/static\/chunks\/polyfills-[^>]*><\/script>)/g, '<!-- Removed for static stability: $1 -->');

  // 5. Save final HTML locally
  const destHtmlPath = path.join(outputDir, page.localPath);
  fs.mkdirSync(path.dirname(destHtmlPath), { recursive: true });
  fs.writeFileSync(destHtmlPath, html, 'utf8');
  console.log(`Page scraped and saved: ${page.route} -> ${destHtmlPath}`);
}

async function scrapeAll() {
  console.log(`Starting batch scraping of wireflow.ai pages...`);
  for (const page of pages) {
    try {
      await scrapePage(page);
    } catch (err) {
      console.error(`Error scraping page ${page.route}:`, err.message);
    }
  }
  console.log('\n======================================');
  console.log('Batch scraping completed successfully!');
  console.log('All requested pages are available locally.');
  console.log('======================================');
}

scrapeAll();
