#!/usr/bin/env node

/**
 * MEGA Connection Test Script
 * 
 * Run this to test your MEGA credentials and connection
 * Usage: node test-mega.js
 */

require('dotenv').config();
const { Storage } = require('megajs');

const MEGA_EMAIL = process.env.MEGA_EMAIL;
const MEGA_PASSWORD = process.env.MEGA_PASSWORD;

console.log('\n' + '='.repeat(70));
console.log('🧪 MEGA CONNECTION TEST');
console.log('='.repeat(70) + '\n');

// Check environment variables
console.log('1️⃣ Checking environment variables...');
if (!MEGA_EMAIL) {
  console.error('   ❌ MEGA_EMAIL not set');
  console.error('   → Add MEGA_EMAIL=your_email@example.com to .env file');
  process.exit(1);
}
if (!MEGA_PASSWORD) {
  console.error('   ❌ MEGA_PASSWORD not set');
  console.error('   → Add MEGA_PASSWORD=your_password to .env file');
  process.exit(1);
}
console.log(`   ✅ MEGA_EMAIL: ${MEGA_EMAIL}`);
console.log(`   ✅ MEGA_PASSWORD: ${'*'.repeat(MEGA_PASSWORD.length)}`);

// Test connection
console.log('\n2️⃣ Testing MEGA connection...');

async function testMega() {
  try {
    console.log('   🔐 Connecting to MEGA...');
    
    const storage = new Storage({
      email: MEGA_EMAIL,
      password: MEGA_PASSWORD,
      autoload: true
    });

    const megaStorage = await storage.ready;
    
    console.log('   ✅ Connection successful!');
    
    // Test storage info
    console.log('\n3️⃣ Checking storage information...');
    
    try {
      if (megaStorage.mroot) {
        console.log('   ✅ Root folder accessible');
        
        if (megaStorage.mroot.size !== undefined) {
          const sizeGB = (megaStorage.mroot.size / 1024 / 1024 / 1024).toFixed(2);
          console.log(`   📦 Used space: ${sizeGB} GB`);
        } else {
          console.log('   ⚠️  Size property not available (this is OK)');
        }
      } else {
        console.log('   ⚠️  Root folder not accessible (this is OK)');
      }
    } catch (infoError) {
      console.log('   ⚠️  Could not read storage info (this is OK)');
    }
    
    // Test file listing
    console.log('\n4️⃣ Testing file operations...');
    try {
      const files = Object.values(megaStorage.files || {});
      console.log(`   ✅ Can access files (${files.length} files found)`);
      
      if (files.length > 0) {
        console.log('   📁 Sample files:');
        files.slice(0, 3).forEach(file => {
          console.log(`      - ${file.name} (${(file.size / 1024).toFixed(2)} KB)`);
        });
      }
    } catch (fileError) {
      console.log('   ⚠️  Could not list files:', fileError.message);
    }
    
    // Test account info
    console.log('\n5️⃣ Checking account information...');
    try {
      if (megaStorage.user) {
        console.log('   ✅ Account info accessible');
        if (megaStorage.user.email) {
          console.log(`   📧 Email: ${megaStorage.user.email}`);
        }
        if (megaStorage.user.name) {
          console.log(`   👤 Name: ${megaStorage.user.name}`);
        }
      } else {
        console.log('   ⚠️  Account info not available');
      }
    } catch (userError) {
      console.log('   ⚠️  Could not read account info');
    }
    
    console.log('\n' + '='.repeat(70));
    console.log('✅ MEGA TEST PASSED - Your credentials work!');
    console.log('='.repeat(70) + '\n');
    
    console.log('💡 Next steps:');
    console.log('   1. Your MEGA connection is working');
    console.log('   2. The server should now work correctly');
    console.log('   3. If you still see errors, check the QUICK_FIX.md file');
    console.log('');
    
    process.exit(0);
    
  } catch (error) {
    console.error('\n   ❌ Connection failed:', error.message);
    
    console.log('\n' + '='.repeat(70));
    console.log('❌ MEGA TEST FAILED');
    console.log('='.repeat(70) + '\n');
    
    console.log('🔍 Troubleshooting:');
    
    if (error.message.includes('ELOGIN') || error.message.includes('credentials')) {
      console.log('   ❌ Invalid credentials');
      console.log('   → Check your MEGA email and password');
      console.log('   → Try logging in at https://mega.nz to verify');
    } else if (error.message.includes('ETOOMANY')) {
      console.log('   ❌ Too many login attempts');
      console.log('   → Wait 5-10 minutes before trying again');
      console.log('   → MEGA rate limits login attempts');
    } else if (error.message.includes('ENOENT') || error.message.includes('network')) {
      console.log('   ❌ Network error');
      console.log('   → Check your internet connection');
      console.log('   → Check if mega.nz is accessible');
    } else {
      console.log('   ❌ Unknown error');
      console.log('   → Error details:', error.message);
      console.log('   → Check MEGA service status at https://mega.nz');
    }
    
    console.log('');
    process.exit(1);
  }
}

// Run test
testMega();
