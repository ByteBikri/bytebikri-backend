# MEGA Storage Initialization Fix

## Problem
The MEGA storage initialization is failing with error:
```
❌ MEGA initialization failed: Cannot read properties of undefined (reading 'size')
```

## Root Cause
The `megaStorage.mroot` property is undefined after the Storage instance is created. This happens because:
1. MEGA credentials might not be set in environment variables
2. The storage object structure has changed or isn't fully loaded
3. The `mroot` property doesn't exist immediately after initialization

## Solution

### 1. Check Environment Variables
Ensure your `.env` file contains:
```env
MEGA_EMAIL=your_email@example.com
MEGA_PASSWORD=your_password
```

### 2. Fix the initMega() function

Replace the current initMega function with this safer version:

```javascript
async function initMega() {
  try {
    console.log('🔐 Connecting to MEGA...');

    if (!MEGA_EMAIL || !MEGA_PASSWORD) {
      throw new Error('MEGA_EMAIL and MEGA_PASSWORD must be set in environment variables');
    }

    // Create storage instance
    const storage = new Storage({
      email: MEGA_EMAIL,
      password: MEGA_PASSWORD,
      autoload: true
    });

    // Wait for ready event
    megaStorage = await storage.ready;

    console.log('✅ MEGA storage initialized');
    
    // Safely check for storage info
    try {
      if (megaStorage.mroot && typeof megaStorage.mroot.size === 'number') {
        const sizeGB = (megaStorage.mroot.size / 1024 / 1024 / 1024).toFixed(2);
        console.log(`📦 Available space: ${sizeGB} GB`);
      } else {
        console.log('📦 MEGA storage ready (space calculation unavailable)');
      }
    } catch (sizeError) {
      console.log('📦 MEGA storage ready (could not determine space)');
    }

    return megaStorage;
  } catch (error) {
    console.error('❌ MEGA initialization failed:', error.message);
    throw error;
  }
}
```

### 3. Alternative: Remove size check entirely

If you don't need to display the available space, simplify to:

```javascript
async function initMega() {
  try {
    console.log('🔐 Connecting to MEGA...');

    if (!MEGA_EMAIL || !MEGA_PASSWORD) {
      throw new Error('MEGA credentials not configured');
    }

    megaStorage = await new Storage({
      email: MEGA_EMAIL,
      password: MEGA_PASSWORD,
      autoload: true
    }).ready;

    console.log('✅ MEGA storage initialized and ready');
    return megaStorage;
  } catch (error) {
    console.error('❌ MEGA initialization failed:', error.message);
    throw error;
  }
}
```

### 4. Update the initialization call

Change the bottom initialization from:
```javascript
initMega().catch(err => {
  console.error('⚠️ MEGA initialization failed (will retry on first upload):', err.message);
});
```

To:
```javascript
initMega()
  .then(() => console.log('✅ MEGA ready for uploads'))
  .catch(err => {
    console.error('⚠️ MEGA initialization failed (will retry on first upload):', err.message);
    megaStorage = null; // Ensure it's null so retry logic works
  });
```

## Testing

After applying the fix:

1. Stop the server
2. Set MEGA credentials in `.env`
3. Restart the server
4. Check logs for successful initialization

## Expected Output

```
🔐 Connecting to MEGA...
✅ MEGA storage initialized and ready
✅ MEGA ready for uploads
```

## Fallback Strategy

If MEGA continues to fail, the code already has retry logic in `uploadToMega()`:
```javascript
if (!megaStorage) {
  await initMega();
}
```

This ensures uploads will work even if initial connection fails.
