import type { ItemId } from '../../packages/core/src/protocol/items';
import { ITEM_VISUALS } from '../world/itemCatalog';

/** Crisp inline SVG silhouette icons for every physical inventory item. */
export const ItemSvgIcon = ({ id, color, secondary, outline }: { id: ItemId; color: string; secondary: string; outline: string }) => {
  switch (id) {
    case 'timber':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="4" y="9" width="16" height="7" rx="3" fill={color} stroke={outline} strokeWidth="1.6" /><circle cx="7" cy="12.5" r="2.6" fill={secondary} stroke={outline} strokeWidth="1.3" /></svg>;
    case 'stone':
      return <svg viewBox="0 0 24 24" className="item-svg"><polygon points="5,15 7,8 14,6 19,10 18,17 10,18" fill={color} stroke={outline} strokeWidth="1.6" strokeLinejoin="round" /><polygon points="7,8 14,6 15,11 9,12" fill={secondary} opacity="0.6" /></svg>;
    case 'clay':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M5 14c0-4 3-7 7-7s7 3 7 7-2 4-7 4-7-1-7-4Z" fill={color} stroke={outline} strokeWidth="1.6" /><ellipse cx="10" cy="11" rx="2.5" ry="1.4" fill={secondary} /></svg>;
    case 'prism_shard':
      return <svg viewBox="0 0 24 24" className="item-svg"><polygon points="12,3 18,11 12,21 6,11" fill={color} stroke={outline} strokeWidth="1.6" strokeLinejoin="round" /><polygon points="12,3 15,11 12,15 9,11" fill={secondary} /></svg>;
    case 'wild_pigment':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M8 7h8l2 9c0 3-2.5 4-6 4s-6-1-6-4l2-9Z" fill={color} stroke={outline} strokeWidth="1.6" /><path d="M9 7l3-3 3 3" fill="none" stroke={outline} strokeWidth="1.6" /></svg>;
    case 'iron_scrap':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M5 16l4-8h6l4 4-3 6H8Z" fill={color} stroke={outline} strokeWidth="1.6" strokeLinejoin="round" /><path d="M9 11h5" stroke={secondary} strokeWidth="1.8" strokeLinecap="round" /></svg>;
    case 'lantern':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M9 6a3 3 0 0 1 6 0" fill="none" stroke={outline} strokeWidth="1.6" /><rect x="7" y="7" width="10" height="12" rx="2.5" fill={color} stroke={outline} strokeWidth="1.6" /><rect x="9.5" y="10" width="5" height="6" rx="1" fill={secondary} /></svg>;
    case 'hammer':
      return <svg viewBox="0 0 24 24" className="item-svg"><line x1="12" y1="9" x2="12" y2="20" stroke={color} strokeWidth="3.2" strokeLinecap="round" /><rect x="6" y="4" width="12" height="6" rx="1.6" fill={secondary} stroke={outline} strokeWidth="1.5" /></svg>;
    case 'crowbar':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M6 19 15 6c1.5-2 4-1.5 4 .5" fill="none" stroke={color} strokeWidth="3.2" strokeLinecap="round" /><path d="M6 19 15 6" fill="none" stroke={outline} strokeWidth="1" /></svg>;
    case 'sign_banner':
      return <svg viewBox="0 0 24 24" className="item-svg"><line x1="7" y1="4" x2="7" y2="20" stroke={outline} strokeWidth="2" strokeLinecap="round" /><path d="M8 5h11l-2.5 4 2.5 4H8Z" fill={color} stroke={outline} strokeWidth="1.5" strokeLinejoin="round" /></svg>;
    case 'crate':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="4" y="6" width="16" height="13" rx="2" fill={color} stroke={outline} strokeWidth="1.6" /><line x1="4" y1="11" x2="20" y2="11" stroke={outline} strokeWidth="1.4" /><line x1="12" y1="6" x2="12" y2="19" stroke={secondary} strokeWidth="1.6" /></svg>;
    case 'lockbox':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="4" y="7" width="16" height="12" rx="2" fill={color} stroke={outline} strokeWidth="1.6" /><rect x="10" y="11" width="4" height="4.5" rx="1" fill={secondary} stroke={outline} strokeWidth="1.2" /></svg>;
    case 'iron_key':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="8" cy="12" r="3.8" fill={color} stroke={outline} strokeWidth="1.6" /><path d="M12 12h8m-2 0v3m-3-3v2.5" stroke={outline} strokeWidth="1.8" strokeLinecap="round" /></svg>;
    case 'bearer_token':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="12" cy="12" r="7.5" fill={color} stroke={outline} strokeWidth="1.6" /><polygon points="12,7 14,11 18,12 14,13 12,17 10,13 6,12 10,11" fill={secondary} /></svg>;
    case 'wheat':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M12 20V8" stroke={outline} strokeWidth="1.6" /><path d="M12 8c-3-1-4-4-4-4s3 0 4 3c1-3 4-3 4-3s-1 3-4 4Z" fill={color} stroke={outline} strokeWidth="1.2" /><path d="M12 12c-3-1-4-3.5-4-3.5S11 9 12 11.5C13 9 16 8.5 16 8.5S15 11 12 12Z" fill={secondary} /></svg>;
    case 'wheat_seed':
      return <svg viewBox="0 0 24 24" className="item-svg"><ellipse cx="9" cy="13" rx="3.2" ry="4.4" fill={color} stroke={outline} strokeWidth="1.4" /><ellipse cx="15" cy="12" rx="3" ry="4.2" fill={secondary} stroke={outline} strokeWidth="1.4" /></svg>;
    case 'herb':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M12 20c0-8 6-12 6-12s-1 8-6 12Z" fill={color} stroke={outline} strokeWidth="1.4" /><path d="M12 20C12 12 6 8 6 8s1 8 6 12Z" fill={secondary} stroke={outline} strokeWidth="1.4" /></svg>;
    case 'herb_seed':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="12" cy="12" r="3.2" fill={color} stroke={outline} strokeWidth="1.4" /><circle cx="8" cy="15" r="2.2" fill={secondary} /><circle cx="16" cy="15" r="2.2" fill={secondary} /></svg>;
    case 'berry':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="9" cy="13" r="3.4" fill={color} stroke={outline} strokeWidth="1.4" /><circle cx="15" cy="13.5" r="3.2" fill={secondary} stroke={outline} strokeWidth="1.3" /><circle cx="12" cy="9" r="2.8" fill={color} stroke={outline} strokeWidth="1.3" /></svg>;
    case 'egg':
      return <svg viewBox="0 0 24 24" className="item-svg"><ellipse cx="12" cy="13" rx="5.2" ry="6.6" fill={color} stroke={outline} strokeWidth="1.5" /><ellipse cx="10.5" cy="11" rx="1.6" ry="2.2" fill={secondary} /></svg>;
    case 'wool':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="12" cy="12" r="6.4" fill={color} stroke={outline} strokeWidth="1.5" /><circle cx="9" cy="11" r="2.4" fill={secondary} /><circle cx="15" cy="12.5" r="2.2" fill={secondary} /></svg>;
    case 'raw_meat':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M6 14c0-5 4-8 8-7 3 .6 5 3.4 4.4 6.2C17.6 16.6 14 19 10.5 18.4 8 18 6 16.4 6 14Z" fill={color} stroke={outline} strokeWidth="1.5" /><circle cx="14.5" cy="11" r="1.5" fill={secondary} /></svg>;
    case 'cooked_meat':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M6 14c0-5 4-8 8-7 3 .6 5 3.4 4.4 6.2C17.6 16.6 14 19 10.5 18.4 8 18 6 16.4 6 14Z" fill={color} stroke={outline} strokeWidth="1.5" /><path d="M9 13h6" stroke={secondary} strokeWidth="1.6" strokeLinecap="round" /></svg>;
    case 'bread':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M5 13c0-4 3-7 7-7s7 3 7 7v3H5v-3Z" fill={color} stroke={outline} strokeWidth="1.5" /><path d="M8 12h8" stroke={secondary} strokeWidth="1.5" strokeLinecap="round" /></svg>;
    case 'bandage':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="5" y="9" width="14" height="6" rx="2" fill={color} stroke={outline} strokeWidth="1.5" /><rect x="10" y="9" width="4" height="6" fill={secondary} /></svg>;
    case 'book_relic':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="5" y="4" width="14" height="16" rx="2" fill={color} stroke={outline} strokeWidth="1.5" /><rect x="5" y="4" width="3.5" height="16" rx="1" fill={outline} opacity="0.45" /><line x1="10.5" y1="8.5" x2="16" y2="8.5" stroke={secondary} strokeWidth="1.4" strokeLinecap="round" /><line x1="10.5" y1="12" x2="16" y2="12" stroke={secondary} strokeWidth="1.4" strokeLinecap="round" /></svg>;
    case 'disc_relic':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="12" cy="12" r="8" fill="#2b2625" stroke={outline} strokeWidth="1.4" /><circle cx="12" cy="12" r="5.5" fill="none" stroke="#524a46" strokeWidth="0.7" /><circle cx="12" cy="12" r="3" fill={secondary} /><circle cx="12" cy="12" r="1" fill="#f4efe4" /></svg>;
    case 'floppy_relic':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="4" y="4" width="16" height="16" rx="2" fill={color} stroke={outline} strokeWidth="1.5" /><rect x="7" y="4" width="10" height="5" rx="1" fill={secondary} /><rect x="6.5" y="12" width="11" height="6" rx="1" fill="#f4efe4" /></svg>;
    case 'stick':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M6 19 17 5M12 11l5 1" fill="none" stroke={outline} strokeWidth="4.4" strokeLinecap="round" /><path d="M6 19 17 5M12 11l5 1" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" /></svg>;
    case 'flour':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M8 7h8l3 9c0 3-3 4-7 4s-7-1-7-4l3-9Z" fill={color} stroke={outline} strokeWidth="1.5" /><path d="M8 7c1-3 7-3 8 0" fill={secondary} stroke={outline} strokeWidth="1.5" /><path d="M12 11v6M9.5 13l2.5 2 2.5-2" fill="none" stroke={outline} strokeWidth="1.2" strokeLinecap="round" /></svg>;
    case 'cloth':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M4 8l12-3 4 11-12 3Z" fill={color} stroke={outline} strokeWidth="1.5" strokeLinejoin="round" /><path d="M7 11l10-2.5M8.2 14.5l10-2.5" stroke={secondary} strokeWidth="1.5" strokeDasharray="2 1.6" /></svg>;
    case 'cooked_egg':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M5 13c-1-4 3-7 6-6 3-2 8 0 8 4 2 4-2 7-5 6-4 2-8 0-9-4Z" fill="#fffdf6" stroke={outline} strokeWidth="1.5" /><circle cx="12" cy="12" r="3.2" fill={color} stroke={secondary} strokeWidth="1" /></svg>;
    case 'campfire_kit':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M5 19 19 15M5 15l14 4" stroke={outline} strokeWidth="3" strokeLinecap="round" /><path d="M12 4c1 3 4 4 4 7a4 4 0 0 1-8 0c0-2 1-2.500 1.500-4 1 .5 1.500 1 1.500 2 1-1.500 1.500-3 1-5Z" fill={color} stroke={outline} strokeWidth="1.4" /><circle cx="12" cy="12" r="1.5" fill={secondary} /></svg>;
    case 'herb_tea':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M5 10h11v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4v-5Z" fill={color} stroke={outline} strokeWidth="1.5" /><path d="M16 11h2a2 2 0 0 1 0 5h-2" fill="none" stroke={outline} strokeWidth="1.5" /><path d="M8.5 7c-1-1.500 1-2 0-3.500M12.500 7c-1-1.500 1-2 0-3.500" fill="none" stroke={secondary} strokeWidth="1.4" strokeLinecap="round" /></svg>;
    case 'stone_axe':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M7 20 15 7" stroke={outline} strokeWidth="4" strokeLinecap="round" /><path d="M7 20 15 7" stroke={secondary} strokeWidth="2" strokeLinecap="round" /><path d="M10 6c3-3 7-2 9 2l-3 4-6-3.500V6Z" fill={color} stroke={outline} strokeWidth="1.5" strokeLinejoin="round" /></svg>;
    case 'iron_ore':
      return <svg viewBox="0 0 24 24" className="item-svg"><polygon points="5,15 7,8 14,6 19,10 18,17 10,18" fill={color} stroke={outline} strokeWidth="1.5" strokeLinejoin="round" /><circle cx="10" cy="11" r="1.5" fill={secondary} /><circle cx="14.5" cy="13" r="1.8" fill={secondary} /><circle cx="10.5" cy="15" r="1.1" fill={secondary} /></svg>;
    case 'iron_ingot':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M7 9h10l3 7H4l3-7Z" fill={color} stroke={outline} strokeWidth="1.5" strokeLinejoin="round" /><path d="M8 11h8" stroke={secondary} strokeWidth="1.6" strokeLinecap="round" /></svg>;
    default:
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="12" cy="12" r="7" fill={color} stroke={outline} strokeWidth="1.6" /><circle cx="12" cy="12" r="3" fill={secondary} /></svg>;
  }
};

/** 用目录配色画一个物品图标 */
export const ItemGlyph = ({ itemId }: { itemId: ItemId }) => {
  const vis = ITEM_VISUALS[itemId];
  return <ItemSvgIcon id={itemId} color={vis.primary} secondary={vis.secondary} outline={vis.outline} />;
};
