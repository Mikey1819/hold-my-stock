import React, { useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import DateTimePicker, {
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';

import { usePalette } from '@/hooks/use-palette';
import { formatDateShort, formatTimeShort } from '@/utils/format';

interface DateTimeFieldProps {
  valueMs: number;
  onChange: (nextMs: number) => void;
  includeTime?: boolean;
  maximumDate?: Date;
  minimumDate?: Date;
}

export function DateTimeField({
  valueMs,
  onChange,
  includeTime = true,
  maximumDate,
  minimumDate,
}: DateTimeFieldProps) {
  const c = usePalette();
  const [pickerMode, setPickerMode] = useState<'date' | 'time' | null>(null);
  const [iosDraft, setIosDraft] = useState<Date>(new Date(valueMs));
  const [webText, setWebText] = useState('');

  const dateObj = new Date(valueMs);

  const openPicker = (mode: 'date' | 'time') => {
    if (Platform.OS === 'web') {
      const d = new Date(valueMs);
      const pad = (n: number) => String(n).padStart(2, '0');
      const formatted = includeTime
        ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
            d.getHours()
          )}:${pad(d.getMinutes())}`
        : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      setWebText(formatted);
    }
    setIosDraft(new Date(valueMs));
    setPickerMode(mode);
  };

  const applyDatePart = (base: Date, picked: Date): number => {
    const next = new Date(base);
    next.setFullYear(picked.getFullYear(), picked.getMonth(), picked.getDate());
    return next.getTime();
  };

  const applyTimePart = (base: Date, picked: Date): number => {
    const next = new Date(base);
    next.setHours(picked.getHours(), picked.getMinutes(), 0, 0);
    return next.getTime();
  };

  const handleAndroidChange = (event: DateTimePickerEvent, selected?: Date) => {
    const mode = pickerMode;
    setPickerMode(null);
    if (event.type !== 'set' || !selected || !mode) return;
    if (mode === 'date') {
      onChange(applyDatePart(dateObj, selected));
    } else {
      onChange(applyTimePart(dateObj, selected));
    }
  };

  const handleIosConfirm = () => {
    const mode = pickerMode;
    setPickerMode(null);
    if (!mode) return;
    if (mode === 'date') {
      onChange(applyDatePart(dateObj, iosDraft));
    } else {
      onChange(applyTimePart(dateObj, iosDraft));
    }
  };

  const handleWebConfirm = () => {
    const parsed = Date.parse(webText.replace(' ', 'T'));
    setPickerMode(null);
    if (Number.isFinite(parsed)) {
      onChange(parsed);
    }
  };

  return (
    <View>
      <View style={styles.row}>
        <Pressable
          onPress={() => openPicker('date')}
          style={[
            styles.pill,
            { backgroundColor: c.surfaceAlt, borderColor: c.border, flex: 1 },
          ]}>
          <Ionicons name="calendar-outline" size={16} color={c.accent} />
          <Text style={[styles.pillText, { color: c.text }]}>
            {formatDateShort(valueMs)}
          </Text>
        </Pressable>

        {includeTime && (
          <Pressable
            onPress={() => openPicker('time')}
            style={[
              styles.pill,
              { backgroundColor: c.surfaceAlt, borderColor: c.border },
            ]}>
            <Ionicons name="time-outline" size={16} color={c.accent} />
            <Text style={[styles.pillText, { color: c.text }]}>
              {formatTimeShort(valueMs)}
            </Text>
          </Pressable>
        )}
      </View>

      {Platform.OS === 'android' && pickerMode && (
        <DateTimePicker
          value={dateObj}
          mode={pickerMode}
          display="default"
          maximumDate={maximumDate}
          minimumDate={minimumDate}
          onChange={handleAndroidChange}
        />
      )}

      {Platform.OS === 'ios' && pickerMode && (
        <Modal transparent animationType="slide" visible>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setPickerMode(null)}>
            <Pressable
              style={[styles.modalSheet, { backgroundColor: c.surface }]}
              onPress={(e) => e.stopPropagation()}>
              <View style={[styles.modalHeader, { borderBottomColor: c.border }]}>
                <Pressable onPress={() => setPickerMode(null)}>
                  <Text style={[styles.modalBtn, { color: c.textSecondary }]}>
                    Cancel
                  </Text>
                </Pressable>
                <Text style={[styles.modalTitle, { color: c.text }]}>
                  {pickerMode === 'date' ? 'Select Date' : 'Select Time'}
                </Text>
                <Pressable onPress={handleIosConfirm}>
                  <Text
                    style={[
                      styles.modalBtn,
                      { color: c.accent, fontWeight: '700' },
                    ]}>
                    Done
                  </Text>
                </Pressable>
              </View>
              <DateTimePicker
                value={iosDraft}
                mode={pickerMode}
                display="spinner"
                maximumDate={maximumDate}
                minimumDate={minimumDate}
                onChange={(_, d) => {
                  if (d) setIosDraft(d);
                }}
              />
            </Pressable>
          </Pressable>
        </Modal>
      )}

      {Platform.OS === 'web' && pickerMode && (
        <Modal transparent animationType="fade" visible>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setPickerMode(null)}>
            <Pressable
              style={[
                styles.webDialog,
                { backgroundColor: c.surface, borderColor: c.border },
              ]}
              onPress={(e) => e.stopPropagation()}>
              <Text style={[styles.modalTitle, { color: c.text, marginBottom: 8 }]}>
                {includeTime ? 'Enter Date & Time (YYYY-MM-DD HH:MM)' : 'Enter Date (YYYY-MM-DD)'}
              </Text>
              <TextInput
                value={webText}
                onChangeText={setWebText}
                placeholder="2026-12-15 22:30"
                placeholderTextColor={c.textMuted}
                style={[
                  styles.webInput,
                  {
                    backgroundColor: c.surfaceAlt,
                    borderColor: c.border,
                    color: c.text,
                  },
                ]}
              />
              <View style={styles.webActions}>
                <Pressable onPress={() => setPickerMode(null)} style={styles.webBtn}>
                  <Text style={{ color: c.textSecondary, fontWeight: '600' }}>
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  onPress={handleWebConfirm}
                  style={[styles.webBtn, { backgroundColor: c.accent }]}>
                  <Text style={{ color: c.accentText, fontWeight: '700' }}>
                    Apply
                  </Text>
                </Pressable>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
  pillText: {
    fontSize: 14,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingBottom: 24,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  modalBtn: {
    fontSize: 15,
  },
  webDialog: {
    margin: 24,
    padding: 18,
    borderRadius: 14,
    borderWidth: 1,
    alignSelf: 'center',
    width: '90%',
    maxWidth: 380,
    marginBottom: 'auto',
    marginTop: 'auto',
  },
  webInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    marginBottom: 14,
  },
  webActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  webBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
});
