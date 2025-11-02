#!/bin/bash

# MEGA Storage Fix Script
# This script helps fix the MEGA initialization error

echo "========================================================================"
echo "🔧 ByteBikri MEGA Storage Fix Script"
echo "========================================================================"
echo ""

# Check if .env exists
if [ ! -f .env ]; then
    echo "⚠️  No .env file found"
    echo "📝 Creating .env from template..."
    
    if [ -f .env.example ]; then
        cp .env.example .env
        echo "✅ Created .env file"
        echo "⚠️  IMPORTANT: Edit .env and add your MEGA credentials!"
        echo ""
    else
        echo "❌ .env.example not found"
        echo "Please create .env manually with:"
        echo "  MEGA_EMAIL=your_email@example.com"
        echo "  MEGA_PASSWORD=your_password"
        echo ""
    fi
else
    echo "✅ .env file exists"
fi

# Check if MEGA credentials are set
echo "🔍 Checking MEGA credentials..."
source .env 2>/dev/null

if [ -z "$MEGA_EMAIL" ]; then
    echo "❌ MEGA_EMAIL not set in .env"
    MISSING_CREDS=1
else
    echo "✅ MEGA_EMAIL is set"
fi

if [ -z "$MEGA_PASSWORD" ]; then
    echo "❌ MEGA_PASSWORD not set in .env"
    MISSING_CREDS=1
else
    echo "✅ MEGA_PASSWORD is set"
fi

echo ""

if [ "$MISSING_CREDS" = "1" ]; then
    echo "⚠️  Please edit .env and add your MEGA credentials"
    echo "   Then run this script again"
    echo ""
    exit 1
fi

# Check if megajs is installed
echo "📦 Checking dependencies..."
if npm list megajs >/dev/null 2>&1; then
    echo "✅ megajs is installed"
else
    echo "⚠️  megajs not found"
    echo "📥 Installing megajs..."
    npm install megajs
    
    if [ $? -eq 0 ]; then
        echo "✅ megajs installed successfully"
    else
        echo "❌ Failed to install megajs"
        exit 1
    fi
fi

echo ""

# Test MEGA connection
echo "🧪 Testing MEGA connection..."
echo ""

if [ -f test-mega.js ]; then
    node test-mega.js
    TEST_RESULT=$?
    
    if [ $TEST_RESULT -eq 0 ]; then
        echo ""
        echo "========================================================================"
        echo "✅ MEGA FIX COMPLETE!"
        echo "========================================================================"
        echo ""
        echo "Your MEGA storage is working correctly."
        echo ""
        echo "Next steps:"
        echo "  1. Review the fix options in QUICK_FIX.md"
        echo "  2. Apply one of the fixes to your code"
        echo "  3. Restart your server: npm start"
        echo ""
    else
        echo ""
        echo "========================================================================"
        echo "❌ MEGA CONNECTION FAILED"
        echo "========================================================================"
        echo ""
        echo "Please check:"
        echo "  1. Your MEGA credentials in .env"
        echo "  2. Your internet connection"
        echo "  3. MEGA service status at https://mega.nz"
        echo ""
        echo "See MEGA_FIX.md for detailed troubleshooting"
        echo ""
    fi
else
    echo "⚠️  test-mega.js not found, skipping connection test"
    echo ""
    echo "Manual test: node test-mega.js"
    echo ""
fi

echo "📚 Documentation:"
echo "  - README_MEGA_FIX.md  : Complete guide"
echo "  - QUICK_FIX.md        : Fast fix instructions"
echo "  - MEGA_FIX.md         : Detailed explanation"
echo ""
