'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import CommerceAnalytics from '@packages/components/commerce-analytics';
import { useLanguage } from '@packages/components/language-switcher';
import { canAdmin } from '@packages/utils/admin-access';
import useAdmin from '../../hooks/useAdmin';
import axios from '../../../utils/axioInstance';

export default function AdminStatisticsPage() {
  const { admin } = useAdmin();
  const [shopId, setShopId] = useState('');
  const { language } = useLanguage();
  const shops = useQuery({ queryKey: ['admin-statistics-shops'], queryFn: async () => (await axios.get('/admin/lookup', { params: { kind: 'shops', search: '', all: true } })).data.rows, enabled: canAdmin(admin, 'overview') });
  return <CommerceAnalytics key={admin?.id || 'loading'} client={axios} endpoint="/admin/analytics" scope={`admin:${admin?.id}`} enabled={canAdmin(admin, 'overview')} admin shopId={shopId} onClearShop={() => setShopId('')} onSelectShop={setShopId} extraFilters={<label className="admin-label flex-1 basis-48">{language === 'vi' ? 'Lọc theo cửa hàng' : 'Filter by shop'}<select className="admin-control" value={shopId} onChange={event => setShopId(event.target.value)}><option value="">{language === 'vi' ? 'Tất cả cửa hàng' : 'All shops'}</option>{shops.data?.map((shop: { id: string; name: string }) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}</select>{shops.isError && <span role="alert" className="text-red-400">{language === 'vi' ? 'Không thể tải danh sách cửa hàng.' : 'Could not load shops.'}</span>}</label>} />;
}
