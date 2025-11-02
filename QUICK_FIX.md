# Quick Fix for MEGA Initialization Error

## The Problem
```
❌ MEGA initialization failed: Cannot read properties of undefined (reading 'size')
```

## The Quick Fix

Find this line in your code (around line 120-130):
```javascript
console.log(`📦 Available space: ${(megaStorage.mroot.size / 1024 / 1024 / 1024).toFixed(2)} GB`);
```

Replace it with:
```javascript
// Safely check for storage info
if (megaStorage.mroot && megaStorage.mroot.size) {
  console.log(`📦 Available space: ${(megaStorage.mroot.size / 1024 / 1024 / 1024).toFixed(2)} GB`);
} else {
  console.log('📦 MEGA storage ready');
}
```

## Or Even Simpler

Just remove or comment out that line entirely:
```javascript
console.log('✅ MEGA storage initialized');
// console.log(`📦 Available space: ${(megaStorage.mroot.size / 1024 / 1024 / 1024).toFixed(2)} GB`);
```

## Why This Happens

The `mroot` property might not be immediately available after MEGA initialization, or it might not exist for certain account types. The storage is still functional for uploads/downloads even without this property.

## Test After Fix

1. Save the file
2. Restart your server
3. You should see:
   ```
   🔐 Connecting to MEGA...
   ✅ MEGA storage initialized
   📦 MEGA storage ready
   ```

## Alternative: Use the Patched Module

Instead of modifying your main file, you can use the patched module:

1. In your index.js, replace the MEGA initialization section with:
   ```javascript
   const { initMega, uploadToMega, deleteFromMega } = require('./mega-init-patch');
   ```

2. Remove your existing initMega, uploadToMega, and deleteFromMega functions

3. The patched module handles all edge cases automatically

## Environment Variables Check

Make sure you have these set:
```bash
# Check if variables are set
echo $MEGA_EMAIL
echo $MEGA_PASSWORD
```

If they're not set, create a `.env` file:
```env
MEGA_EMAIL=your_email@example.com
MEGA_PASSWORD=your_password
```

## Still Having Issues?

If MEGA continues to fail:

1. **Check credentials**: Log into https://mega.nz with your credentials
2. **Check rate limits**: MEGA limits login attempts
3. **Check account status**: Ensure your MEGA account is active
4. **Use fallback**: The code will retry on first upload attempt

The server will still work - it just won't show the storage space on startup.
