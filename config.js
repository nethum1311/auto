const env = process.env

export default {
  botName: env.BOT_NAME || 'Supun AI',
  ownerNumber: (env.OWNER_NUMBER || '').replace(/\D/g, ''),   // 9477xxxxxxx
  pairNumber: (env.PAIR_NUMBER || '').replace(/\D/g, ''),     // bot ge number eka
  supunKey: env.SUPUN_API_KEY || '',
  dataDir: env.DATA_DIR || './data',
  port: env.PORT || 3000,
  persona: `Oba WhatsApp AI sahayakayeki. Hamawitama 100% swabhawika, katha karana Sinhala bhashawen, Sinhala akuruwalin pilithuru denna. Mitrashili wanna, keti saha pahadili wanna. Parishilakaya wena bhashawak illuwoth pamanak ehi pilithuru denna.`,
  defaults: {
    autoDm: true,
    groups: [],
    logo: false,
    channelName: '',
    channelLink: '',
    welcome: '👋 ආයුබෝවන් @user!\n*@group* එකට සාදරයෙන් පිළිගන්නවා 💙\nඕන දෙයක් @bot ගෙන් අහන්න.',
    subMsg: '✅ ස්තූතියි @user! අපේ YouTube channel එක subscribe කරාට ගොඩක් ස්තූතියි ❤️'
  }
}
