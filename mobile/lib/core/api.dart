import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'config.dart';

class ApiError implements Exception {
  ApiError(this.status, this.code, this.message);
  final int status;
  final String code;
  final String message;
  @override
  String toString() => message;
}

/// HTTP client for the customer API. Access tokens live in memory; the refresh
/// token is kept in the platform's secure storage (Keystore / Keychain).
class Api {
  Api._() {
    _dio = Dio(BaseOptions(
      baseUrl: '$apiBaseUrl/api',
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 30),
      headers: {'Accept': 'application/json'},
    ));
  }
  static final Api instance = Api._();
  late final Dio _dio;
  final _storage = const FlutterSecureStorage();
  static const _refreshKey = 'customer_refresh_token';

  String? _access;
  Future<bool>? _refreshing;
  void Function()? onSessionExpired;

  bool get hasSession => _access != null;

  Future<void> saveSession(String access, String refresh) async {
    _access = access;
    await _storage.write(key: _refreshKey, value: refresh);
  }

  Future<void> clearSession() async {
    _access = null;
    await _storage.delete(key: _refreshKey);
  }

  Future<String?> refreshToken() => _storage.read(key: _refreshKey);

  /// Exchanges the stored refresh token for a new pair. Single-flight.
  Future<bool> refresh() {
    return _refreshing ??= () async {
      try {
        final rt = await _storage.read(key: _refreshKey);
        if (rt == null) return false;
        final r = await _dio.post('/auth/refresh', data: {'refreshToken': rt});
        await saveSession(r.data['accessToken'], r.data['refreshToken']);
        return true;
      } on DioException catch (e) {
        if (e.response?.statusCode == 401) await clearSession();
        return false;
      } finally {
        _refreshing = null;
      }
    }();
  }

  Future<dynamic> _send(String method, String path, {Object? data, Map<String, dynamic>? query, Map<String, String>? headers, bool retry = true}) async {
    try {
      final r = await _dio.request(path,
          data: data,
          queryParameters: query?..removeWhere((k, v) => v == null),
          options: Options(method: method, headers: {
            if (_access != null) 'Authorization': 'Bearer $_access',
            ...?headers,
          }));
      return r.data;
    } on DioException catch (e) {
      final res = e.response;
      if (res?.statusCode == 401 && retry && _access != null) {
        if (await refresh()) return _send(method, path, data: data, query: query, headers: headers, retry: false);
        _access = null;
        onSessionExpired?.call();
      }
      if (res == null) {
        throw ApiError(0, 'OFFLINE', "Can't reach the store. Check your internet connection.");
      }
      final body = res.data;
      if (body is Map && body['error'] is Map) {
        final err = body['error'] as Map;
        var msg = (err['message'] ?? 'Something went wrong').toString();
        final details = err['details'];
        if (err['code'] == 'VALIDATION_ERROR' && details is List && details.isNotEmpty && details.first is Map) {
          msg = (details.first as Map)['message']?.toString() ?? msg;
        }
        throw ApiError(res.statusCode ?? 0, (err['code'] ?? 'ERROR').toString(), msg);
      }
      throw ApiError(res.statusCode ?? 0, 'ERROR', 'Something went wrong. Please try again.');
    }
  }

  Future<dynamic> get(String path, [Map<String, dynamic>? query]) => _send('GET', path, query: query);
  Future<dynamic> post(String path, [Object? data, Map<String, String>? headers]) => _send('POST', path, data: data ?? {}, headers: headers);
  Future<dynamic> put(String path, [Object? data]) => _send('PUT', path, data: data ?? {});
  Future<dynamic> patch(String path, [Object? data]) => _send('PATCH', path, data: data ?? {});
  Future<dynamic> delete(String path, [Object? data]) => _send('DELETE', path, data: data);
}

final api = Api.instance;
