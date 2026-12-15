import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Unexpected UI error',
    };
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <View style={styles.wrap}>
        <View style={styles.card}>
          <Text style={styles.title}>Hold on — your data is safe</Text>
          <Text style={styles.body}>
            HoldMyStock ran into an unexpected screen error, but all your stock
            theses and backup copies are safely saved on your device.
          </Text>
          {this.state.message ? (
            <Text style={styles.detail}>{this.state.message}</Text>
          ) : null}
          <Pressable onPress={this.handleReload} style={styles.btn}>
            <Text style={styles.btnText}>Reload Screen</Text>
          </Pressable>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: '#0B1117',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    backgroundColor: '#141D26',
    borderColor: '#263445',
    borderWidth: 1,
    borderRadius: 16,
    padding: 22,
    maxWidth: 380,
    width: '100%',
    gap: 12,
  },
  title: {
    color: '#F1F5F9',
    fontSize: 19,
    fontWeight: '800',
  },
  body: {
    color: '#94A3B8',
    fontSize: 14,
    lineHeight: 20,
  },
  detail: {
    color: '#F87171',
    fontSize: 12,
    fontFamily: 'monospace',
  },
  btn: {
    marginTop: 6,
    backgroundColor: '#2DD4BF',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  btnText: {
    color: '#042F2E',
    fontSize: 15,
    fontWeight: '800',
  },
});
