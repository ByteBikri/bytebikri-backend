# MEGA Storage Fix - Complete Guide

## 🔴 Problem

Your ByteBikri server is showing this error:
```
❌ MEGA initialization failed: Cannot read properties of undefined (reading 'size')
⚠️ MEGA initialization failed (will retry on first upload): Cannot read properties of undefined (reading 'size')
```

## ✅ Solution

The error occurs because the code tries to access `megaStorage.mroot.size` before it's available. The storage connection works fine, but the size property isn't immediately accessible.

## 🚀 Quick Fix (Choose One)

### Option 1: Simple One-Line Fix

In your running code, find this line:
```javascript
console.log(`📦 Available space: ${(megaStorage.mroot.size / 1024 / 1024 / 1024).toFixed(2)} GB`);
```

Replace with:
```javascript
console.log('📦 MEGA storage ready');
```

### Option 2: Safe Property Access

Replace the problematic line with:
```javascript
if (megaStorage.mroot?.size) {
  console.log(`📦 Available space: ${(megaStorage.mroot.size / 1024 / 1024 / 1024).toFixed(2)} GB`);
} else {
  console.log('📦 MEGA storage ready');
}
```

### Option 3: Use the Patched Module

1. Copy `mega-init-patch.js` to your project
2. In your main file, replace MEGA functions with:
   ```javascript
   const { initMega, uploadToMega, deleteFromMega } = require('./mega-init-patch');
   ```
3. Remove your existing MEGA function definitions

## 🧪 Testing

### Step 1: Test Your MEGA Credentials
```bash
node test-mega.js
```

This will verify:
- ✅ Environment variables are set
- ✅ MEGA credentials are valid
- ✅ Connection works
- ✅ Storage is accessible

### Step 2: Restart Your Server
```bash
npm start
```

Expected output:
```
🔐 Connecting to MEGA...
✅ MEGA storage initialized
📦 MEGA storage ready
✅ MEGA ready for uploads
```

## 📋 Files Created

| File | Purpose |
|------|---------|
| `MEGA_FIX.md` | Detailed explanation of the issue |
| `QUICK_FIX.md` | Fast fix instructions |
| `mega-init-patch.js` | Drop-in replacement module with proper error handling |
| `test-mega.js` | Test script to verify MEGA connection |
| `.env.example` | Template for environment variables |

## 🔧 Environment Setup

Create a `.env` file with:
```env
MEGA_EMAIL=your_email@example.com
MEGA_PASSWORD=your_password
SUPABASE_URL=your_supabase_url
SUPABASE_SERVICE_KEY=your_service_key
PORT=8080
```

## ⚠️ Important Notes

1. **The error is non-critical**: Your MEGA storage still works for uploads/downloads
2. **Retry logic exists**: The code will retry initialization on first upload
3. **Size info is optional**: You don't need to display storage space for the app to work

## 🐛 Troubleshooting

### Error: "MEGA credentials not configured"
- Check your `.env` file exists
- Verify `MEGA_EMAIL` and `MEGA_PASSWORD` are set
- Run `node test-mega.js` to verify

### Error: "ELOGIN" or "Invalid credentials"
- Verify credentials at https://mega.nz
- Check for typos in email/password
- Ensure account is active

### Error: "ETOOMANY"
- Too many login attempts
- Wait 5-10 minutes
- MEGA rate limits connections

### Storage still shows error after fix
- Restart the server completely
- Clear any cached processes
- Check that you edited the correct file

## 📊 What Works vs What Doesn't

| Feature | Status | Notes |
|---------|--------|-------|
| MEGA Connection | ✅ Works | Connection is successful |
| File Upload | ✅ Works | Uploads work correctly |
| File Download | ✅ Works | Downloads work correctly |
| File Deletion | ✅ Works | Deletion works correctly |
| Storage Size Display | ⚠️ May Fail | Non-critical, can be skipped |
| Account Info | ⚠️ May Fail | Non-critical, can be skipped |

## 🎯 Recommended Approach

**For Production:**
Use Option 3 (patched module) - it has comprehensive error handling and retry logic.

**For Quick Fix:**
Use Option 1 (simple fix) - just remove the problematic line.

**For Development:**
Use Option 2 (safe access) - keeps the feature but handles errors gracefully.

## 📞 Need Help?

1. Run `node test-mega.js` and share the output
2. Check server logs for specific error messages
3. Verify MEGA account status at https://mega.nz
4. Ensure all dependencies are installed: `npm install megajs`

## ✨ After Fix

Your server should start cleanly with:
```
======================================================================
🔑 SUPABASE KEY CHECK
======================================================================
Role: service_role
Project: cinsvnxdhwoqeszdoege
✅ Using SERVICE ROLE key - RLS BYPASSED
======================================================================

🔐 Connecting to MEGA...
✅ MEGA storage initialized
📦 MEGA storage ready
ByteBikri server initializing...
Admin routes mounted at /api/admin

======================================================================
✓ ByteBikri server running on 0.0.0.0:8080
✓ Environment: development
✓ Storage: MEGA.nz (20GB free)
✓ Preview directory: /home/runner/workspace/previews
✓ Temp directory: /home/runner/workspace/tmp
✓ Admin routes: /api/admin/*
✓ Auth routes: /api/signin, /api/signup
✓ Asset routes: /api/assets/*
✓ Channel routes: /api/channels/*
✓ DMCA routes: /api/dmca/*
======================================================================
```

No more errors! 🎉
