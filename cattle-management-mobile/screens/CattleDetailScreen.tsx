import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  TextInput,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Alert } from '../utils/alert';
import { MaterialIcons } from '@expo/vector-icons';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { StackNavigationProp } from '@react-navigation/stack';

import { ApiError, cattleAPI } from '../services/api';
import { offlineApi } from '../services/offlineApi';
import { formatCurrency, formatLiters } from '../utils/formatCurrency';
import { formatDate, todayDateOnly } from '../utils/date';
import { useOfflineAPI } from '../hooks/useOfflineAPI';
import { colors, healthColor, radius, spacing, statusColor } from '../constants/theme';
import { LIMITS, type CattleSummary } from '../types';
import type { RootStackParamList } from '../navigation/AppNavigator';

type Nav = StackNavigationProp<RootStackParamList>;
type DetailRoute = RouteProp<RootStackParamList, 'CattleDetail'>;

const CattleDetailScreen = () => {
  const navigation = useNavigation<Nav>();
  const { params } = useRoute<DetailRoute>();
  const { cattleId } = params;

  const [summary, setSummary] = useState<CattleSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { isOnline } = useOfflineAPI();

  // Active ↔ Inactive (his own reason). Goes through the offline layer, so it
  // works without a connection and is sent later.
  const [showInactive, setShowInactive] = useState(false);
  const [inactiveReason, setInactiveReason] = useState('');
  const [changingStatus, setChangingStatus] = useState(false);

  const changeStatus = async (target: 'Active' | 'Inactive', reason?: string) => {
    Keyboard.dismiss();
    setChangingStatus(true);
    try {
      await offlineApi.updateCattle(cattleId, {
        current_status: target,
        ...(target === 'Inactive' ? { inactive_reason: reason?.trim() || null } : {}),
      });
      setShowInactive(false);
      setInactiveReason('');
      if (isOnline) {
        await load();
      } else {
        // Show it now; the change is queued and sent when the connection is back.
        setSummary((prev) =>
          prev
            ? {
                ...prev,
                cattle: {
                  ...prev.cattle,
                  current_status: target,
                  inactive_reason: target === 'Inactive' ? reason?.trim() || undefined : undefined,
                },
              }
            : prev
        );
        Alert.alert('Saved on this phone', 'It will be sent when the connection is back.');
      }
    } catch (err) {
      Alert.alert('Could not change the status', err instanceof ApiError ? err.displayMessage : 'Please try again.');
    } finally {
      setChangingStatus(false);
    }
  };

  const confirmActivate = () => {
    Alert.alert(
      `Make ${summary?.cattle.name ?? 'this cow'} active again?`,
      'She will appear on the daily milk sheet from today.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Make active', onPress: () => void changeStatus('Active') },
      ]
    );
  };

  // Sale form
  const [showSale, setShowSale] = useState(false);
  const [saleDate, setSaleDate] = useState(todayDateOnly());
  const [salePrice, setSalePrice] = useState('');
  const [buyer, setBuyer] = useState('');
  const [selling, setSelling] = useState(false);

  const submitSale = async () => {
    const price = Number(salePrice);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) {
      return Alert.alert('Validation', 'Enter the sale date as YYYY-MM-DD.');
    }
    if (!salePrice || Number.isNaN(price) || price < 0) {
      return Alert.alert('Validation', 'Enter the sale price in FBu.');
    }
    setSelling(true);
    try {
      await cattleAPI.sell(cattleId, {
        sale_date: saleDate,
        sale_price: price,
        buyer: buyer.trim() || undefined,
      });
      Keyboard.dismiss();
      setShowSale(false);
      await load();
    } catch (err) {
      Alert.alert('Could not record the sale', err instanceof ApiError ? err.displayMessage : 'Please try again.');
    } finally {
      setSelling(false);
    }
  };

  const confirmUndoSale = () => {
    Alert.alert('Undo this sale?', 'The animal returns to the herd and the sale income is removed.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Undo sale',
        style: 'destructive',
        onPress: async () => {
          try {
            await cattleAPI.undoSale(cattleId);
            await load();
          } catch (err) {
            Alert.alert('Could not undo', err instanceof ApiError ? err.displayMessage : 'Please try again.');
          }
        },
      },
    ]);
  };

  const load = useCallback(async () => {
    try {
      setSummary(await cattleAPI.summary(cattleId));
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.displayMessage : 'Could not load this animal.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [cattleId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  /** Only for an animal entered by mistake: anything with history is archived instead. */
  const confirmDelete = () => {
    const name = summary?.cattle.name ?? 'this animal';
    Alert.alert(`Delete ${name}?`, 'Use this only for an animal entered by mistake. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await cattleAPI.remove(cattleId);
            await offlineApi.getCattle(); // refresh the cached herd
            navigation.goBack();
          } catch (err) {
            Alert.alert(
              'Delete failed',
              err instanceof ApiError && err.code === 'CATTLE_HAS_HISTORY'
                ? 'This animal has records. Mark it as sold, or set its status to Deceased, to archive it.'
                : err instanceof ApiError
                  ? err.displayMessage
                  : 'Please try again.'
            );
          }
        },
      },
    ]);
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (!summary) {
    return (
      <View style={styles.centered}>
        <MaterialIcons name="error-outline" size={44} color={colors.borderStrong} />
        <Text style={styles.emptyText}>{error ?? 'Animal not found.'}</Text>
        <TouchableOpacity style={styles.retryButton} onPress={load}>
          <Text style={styles.retryText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const { cattle, summary: stats, lifetime, recent_milk_records, recent_feeding_records } = summary;
  const hasHistory = lifetime.milk_record_count > 0 || lifetime.feed_cost > 0 || lifetime.sale_income > 0;
  const isSold = cattle.current_status === 'Sold';
  const isArchived = isSold || cattle.current_status === 'Deceased';
  const isInactive = cattle.current_status === 'Inactive';
  const history = [...(cattle.status_history ?? [])].reverse();

  const age = cattle.age_in_months;
  const ageLabel =
    age == null
      ? '—'
      : age < 12
        ? `${age} months`
        : `${Math.floor(age / 12)}y ${age % 12}m`;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load();
          }}
        />
      }
    >
      {/* Identity */}
      <View style={styles.hero}>
        <View style={styles.heroText}>
          <Text style={styles.name}>{cattle.name}</Text>
          <Text style={styles.tag}>{cattle.tag_number}</Text>
        </View>
        <View style={styles.badges}>
          <Badge label={cattle.current_status} color={statusColor[cattle.current_status]} />
          <Badge label={cattle.health_status} color={healthColor[cattle.health_status]} />
        </View>
      </View>

      {isInactive && (
        <View style={styles.inactiveNote}>
          <MaterialIcons name="pause-circle-outline" size={18} color={colors.textMuted} />
          <Text style={styles.inactiveText}>
            Inactive{cattle.inactive_reason ? ` · ${cattle.inactive_reason}` : ''} — not on the milk sheet
          </Text>
        </View>
      )}

      {/* Profile */}
      <Card title="Profile">
        <Row label="Breed" value={cattle.breed} />
        <Row label="Gender" value={cattle.gender} />
        <Row label="Age" value={ageLabel} />
        <Row label="Date of birth" value={formatDate(cattle.date_of_birth)} />
        {cattle.weight != null && <Row label="Weight" value={`${cattle.weight} kg`} />}
        {cattle.location ? <Row label="Location" value={cattle.location} /> : null}
        {cattle.purchase_date ? (
          <Row label="Purchased" value={formatDate(cattle.purchase_date)} />
        ) : null}
        {cattle.purchase_price != null && (
          <Row label="Purchase price" value={formatCurrency(cattle.purchase_price)} />
        )}
        {cattle.notes ? <Row label="Notes" value={cattle.notes} /> : null}
      </Card>

      {/* Sale */}
      {isSold && (
        <Card title="Sale">
          {cattle.sale_date ? <Row label="Sold on" value={formatDate(cattle.sale_date)} /> : null}
          {cattle.sale_price != null && (
            <Row label="Sale price" value={formatCurrency(cattle.sale_price)} emphasis />
          )}
          {cattle.buyer ? <Row label="Buyer" value={cattle.buyer} /> : null}
        </Card>
      )}

      {/* Lifetime */}
      <Card title="Lifetime">
        <Row label="Milk" value={formatLiters(lifetime.total_liters)} />
        <Row label="Milk income" value={formatCurrency(lifetime.milk_income)} />
        {lifetime.sale_income > 0 && (
          <Row label="Sale income" value={formatCurrency(lifetime.sale_income)} />
        )}
        <Row label="Feed cost" value={formatCurrency(lifetime.feed_cost)} />
        <Row label="Net" value={formatCurrency(lifetime.net)} emphasis />
        {lifetime.first_milk_date && (
          <Row
            label="Milked"
            value={`${formatDate(lifetime.first_milk_date)} – ${formatDate(lifetime.last_milk_date ?? lifetime.first_milk_date)}`}
          />
        )}
      </Card>

      {/* Production */}
      <Card title="Milk — last 30 days">
        <Row
          label="Total"
          value={formatLiters(stats.milk_production.total_liters_30_days)}
          emphasis
        />
        <Row
          label="Daily average"
          value={formatLiters(stats.milk_production.average_daily_liters)}
        />
        <Row label="Records" value={String(stats.milk_production.record_count)} />
        {stats.milk_production.average_quality > 0 && (
          <Row
            label="Average quality"
            value={`${stats.milk_production.average_quality.toFixed(1)} / 10`}
          />
        )}
      </Card>

      <Card title="Feeding — last 7 days">
        <Row
          label="Cost"
          value={formatCurrency(stats.feeding.total_cost_7_days)}
          emphasis
        />
        <Row
          label="Quantity"
          value={`${stats.feeding.total_quantity_kg_7_days.toFixed(1)} kg`}
        />
        <Row label="Records" value={String(stats.feeding.record_count)} />
      </Card>

      {/* Recent rows */}
      {recent_milk_records.length > 0 && (
        <Card title="Recent milk records">
          {recent_milk_records.map((record) => (
            <View key={record._id} style={styles.recordRow}>
              <Text style={styles.recordDate}>{formatDate(record.date_recorded)}</Text>
              <Text style={styles.recordValue}>
                {formatLiters(record.quantity_liters)}
              </Text>
            </View>
          ))}
        </Card>
      )}

      {recent_feeding_records.length > 0 && (
        <Card title="Recent feeding">
          {recent_feeding_records.map((record) => (
            <View key={record._id} style={styles.recordRow}>
              <View>
                <Text style={styles.recordDate}>{formatDate(record.date_recorded)}</Text>
                <Text style={styles.recordSub}>{record.feed_type}</Text>
              </View>
              <View style={styles.recordRight}>
                <Text style={styles.recordValue}>{record.quantity_kg} kg</Text>
                {record.total_cost != null && (
                  <Text style={styles.recordSub}>{formatCurrency(record.total_cost)}</Text>
                )}
              </View>
            </View>
          ))}
        </Card>
      )}

      {history.length > 1 && (
        <Card title="Status history">
          {history.map((entry, index) => (
            <Row
              key={`${entry.changed_at}-${index}`}
              label={formatDate(entry.changed_at)}
              value={entry.reason ? `${entry.status} · ${entry.reason}` : entry.status}
            />
          ))}
        </Card>
      )}

      {/* Active ↔ Inactive works offline; it is queued like any other edit. */}
      {!isArchived && (
        <TouchableOpacity
          style={[styles.statusButton, changingStatus && styles.disabledButton]}
          onPress={isInactive ? confirmActivate : () => setShowInactive(true)}
          disabled={changingStatus}
          accessibilityRole="button"
        >
          <MaterialIcons
            name={isInactive ? 'play-circle-outline' : 'pause-circle-outline'}
            size={20}
            color={colors.text}
          />
          <Text style={styles.statusButtonText}>
            {isInactive ? 'Make active again' : 'Make inactive'}
          </Text>
        </TouchableOpacity>
      )}

      {/* Sale and archive need the server, so they are online-only. */}
      {!isSold && (
        <TouchableOpacity
          style={[styles.sellButton, !isOnline && styles.disabledButton]}
          onPress={() => setShowSale(true)}
          disabled={!isOnline}
        >
          <MaterialIcons name="sell" size={20} color={colors.background} />
          <Text style={styles.sellText}>{isOnline ? 'Mark as sold' : 'Mark as sold (needs connection)'}</Text>
        </TouchableOpacity>
      )}
      {isSold && (
        <TouchableOpacity
          style={[styles.deleteButton, !isOnline && styles.disabledButton]}
          onPress={confirmUndoSale}
          disabled={!isOnline}
        >
          <MaterialIcons name="undo" size={20} color={colors.text} />
          <Text style={styles.deleteText}>Undo sale</Text>
        </TouchableOpacity>
      )}

      {/* Deleting is only for mistakes; animals with records are archived instead. */}
      {!hasHistory && (
        <TouchableOpacity
          style={[styles.deleteButton, !isOnline && styles.disabledButton]}
          onPress={confirmDelete}
          disabled={!isOnline}
        >
          <MaterialIcons name="delete-outline" size={20} color={colors.text} />
          <Text style={styles.deleteText}>Delete (entered by mistake)</Text>
        </TouchableOpacity>
      )}

      <Modal
        visible={showInactive}
        animationType="slide"
        transparent
        onRequestClose={() => { Keyboard.dismiss(); setShowInactive(false); }}
      >
        <KeyboardAvoidingView
          style={styles.overlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Make {cattle.name} inactive</Text>
            <Text style={styles.sheetHint}>
              She stays in the herd with all her records, but is left off the daily milk sheet.
              You can make her active again at any time.
            </Text>
            <Text style={styles.inputLabel}>Reason (optional)</Text>
            <TextInput
              style={styles.input}
              value={inactiveReason}
              onChangeText={setInactiveReason}
              placeholder="e.g. too young, dry"
              placeholderTextColor={colors.textDisabled}
              maxLength={LIMITS.STATUS_REASON_MAX}
              accessibilityLabel="Reason for inactive"
            />
            <View style={styles.sheetActions}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => { Keyboard.dismiss(); setShowInactive(false); }}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmButton, changingStatus && styles.disabledButton]}
                onPress={() => changeStatus('Inactive', inactiveReason)}
                disabled={changingStatus}
              >
                {changingStatus ? (
                  <ActivityIndicator color={colors.background} />
                ) : (
                  <Text style={styles.confirmText}>Make inactive</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={showSale} animationType="slide" transparent onRequestClose={() => { Keyboard.dismiss(); setShowSale(false); }}>
        <KeyboardAvoidingView
          style={styles.overlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Sell {cattle.name}</Text>
            <Text style={styles.sheetHint}>
              The animal moves to the archive with all its records. The sale is added to income.
            </Text>
            <Text style={styles.inputLabel}>Sale date (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.input}
              value={saleDate}
              onChangeText={setSaleDate}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.textDisabled}
            />
            <Text style={styles.inputLabel}>Sale price (FBu) *</Text>
            <TextInput
              style={styles.input}
              value={salePrice}
              onChangeText={setSalePrice}
              keyboardType="numeric"
              placeholder="e.g. 900000"
              placeholderTextColor={colors.textDisabled}
            />
            <Text style={styles.inputLabel}>Buyer</Text>
            <TextInput
              style={styles.input}
              value={buyer}
              onChangeText={setBuyer}
              placeholder="Optional"
              placeholderTextColor={colors.textDisabled}
            />
            <View style={styles.sheetActions}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => { Keyboard.dismiss(); setShowSale(false); }}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmButton, selling && styles.disabledButton]}
                onPress={submitSale}
                disabled={selling}
              >
                {selling ? (
                  <ActivityIndicator color={colors.background} />
                ) : (
                  <Text style={styles.confirmText}>Record sale</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </ScrollView>
  );
};

// ─── Pieces ──────────────────────────────────────────────────────────────────

const Card = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <View style={styles.card}>
    <Text style={styles.cardTitle}>{title}</Text>
    {children}
  </View>
);

const Row = ({
  label,
  value,
  emphasis,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) => (
  <View style={styles.row}>
    <Text style={styles.rowLabel}>{label}</Text>
    <Text style={[styles.rowValue, emphasis && styles.rowValueEmphasis]}>{value}</Text>
  </View>
);

const Badge = ({ label, color }: { label: string; color?: string }) => (
  <View style={[styles.badge, { backgroundColor: color ?? colors.borderStrong }]}>
    <Text style={styles.badgeText}>{label}</Text>
  </View>
);

const styles = StyleSheet.create({
  inactiveNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  inactiveText: { color: colors.textMuted, fontSize: 14, flex: 1 },
  statusButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    marginBottom: spacing.md,
  },
  statusButtonText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  sellButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: spacing.lg,
    marginTop: spacing.lg,
  },
  sellText: { color: colors.background, fontWeight: '700', fontSize: 16 },
  disabledButton: { opacity: 0.5 },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.xl,
  },
  sheetTitle: { color: colors.text, fontSize: 20, fontWeight: '700' },
  sheetHint: { color: colors.textMuted, fontSize: 13, marginTop: spacing.xs, marginBottom: spacing.md },
  inputLabel: { color: colors.textMuted, fontSize: 14, marginTop: spacing.md, marginBottom: spacing.xs },
  input: {
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    padding: spacing.md,
    fontSize: 16,
  },
  sheetActions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xl },
  cancelButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  cancelText: { color: colors.textMuted, fontWeight: '600' },
  confirmButton: {
    flex: 1,
    backgroundColor: colors.primary,
    borderRadius: radius.sm,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  confirmText: { color: colors.background, fontWeight: '700' },
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl * 2 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  emptyText: { color: colors.textDisabled, fontSize: 15, textAlign: 'center' },
  retryButton: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.header,
  },
  retryText: { color: colors.primary, fontWeight: '600' },

  hero: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.lg,
  },
  heroText: { flex: 1 },
  name: { fontSize: 26, fontWeight: 'bold', color: colors.text },
  tag: { fontSize: 14, color: colors.primary, fontWeight: '600', marginTop: 2 },
  badges: { gap: spacing.xs, alignItems: 'flex-end' },
  badge: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.lg,
  },
  badgeText: { color: colors.text, fontSize: 11, fontWeight: '700' },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
    marginBottom: spacing.md,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: spacing.xs,
    gap: spacing.lg,
  },
  rowLabel: { color: colors.textFaint, fontSize: 13 },
  rowValue: { color: colors.textMuted, fontSize: 13, flexShrink: 1, textAlign: 'right' },
  rowValueEmphasis: { color: colors.primary, fontSize: 15, fontWeight: '700' },

  recordRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  recordRight: { alignItems: 'flex-end' },
  recordDate: { color: colors.textMuted, fontSize: 13 },
  recordSub: { color: colors.textFaint, fontSize: 11 },
  recordValue: { color: colors.primary, fontSize: 14, fontWeight: '600' },

  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
    paddingVertical: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  deleteText: { color: colors.danger, fontWeight: '700', fontSize: 15 },
});

export default CattleDetailScreen;
