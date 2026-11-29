import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:task_forge_app/l10n/gen/app_localizations.dart';

import '../network/api_urls.dart';

/// Logo oficial (mismo SVG que `web/public/logo.svg`).
const String kAppLogoSvgAsset = 'assets/images/logo.svg';

/// PNG para iconos del sistema y fallback.
const String kAppLogoPngAsset = 'assets/images/logo.png';

/// Logo TaskForge reutilizable en login, drawer y cabecera.
class AppLogo extends StatelessWidget {
  const AppLogo({super.key, this.size = 40});

  final double size;

  @override
  Widget build(BuildContext context) {
    return SvgPicture.asset(
      kAppLogoSvgAsset,
      width: size,
      height: size,
      fit: BoxFit.contain,
      semanticsLabel: 'TaskForge',
      placeholderBuilder: (_) => Image.asset(
        kAppLogoPngAsset,
        width: size,
        height: size,
        fit: BoxFit.contain,
      ),
    );
  }
}

/// Nombre y logo de la empresa de la sesión. Sin logo, queda el de Task Forge.
class CompanyMark extends StatelessWidget {
  const CompanyMark({super.key, required this.profile, this.size = 32, this.nameStyle});

  final Map<String, dynamic>? profile;
  final double size;
  final TextStyle? nameStyle;

  @override
  Widget build(BuildContext context) {
    final fallback = AppLocalizations.of(context)!.appTitle;
    final role = profile?['role'];
    final permissions = role is Map ? role['permissions'] : null;
    final platform = permissions is List && permissions.map((item) => item.toString()).contains('platform:read');
    final org = profile?['organization'];
    final name = !platform && org is Map ? '${org['name'] ?? ''}'.trim() : '';
    final logo = !platform && org is Map ? '${org['logoUrl'] ?? ''}'.trim() : '';
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (logo.isNotEmpty)
          Image.network(
            resolveUploadUrl(logo),
            width: size,
            height: size,
            fit: BoxFit.contain,
            errorBuilder: (_, __, ___) => AppLogo(size: size),
          )
        else
          AppLogo(size: size),
        const SizedBox(width: 10),
        Flexible(
          child: Text(
            name.isEmpty ? fallback : name,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: nameStyle,
          ),
        ),
      ],
    );
  }
}
