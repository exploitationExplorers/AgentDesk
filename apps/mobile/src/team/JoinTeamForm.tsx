import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useTeamTranslation } from "../i18n/team-translation";
import { colors, teamLayout } from "./team-layout";

export interface TeamInvitation {
  address: string;
  name: string;
  code: string;
}

export function JoinTeamForm({
  busy,
  onJoin,
}: {
  busy: boolean;
  onJoin: (invitation: TeamInvitation) => Promise<boolean>;
}) {
  const labels = useTeamTranslation();
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");

  async function submit() {
    if (await onJoin({ address, name, code })) setCode("");
  }

  const disabled = busy || !address.trim() || !name.trim() || !code.trim();
  return (
    <View style={teamLayout.section}>
      <Text style={teamLayout.heading}>{labels.join}</Text>
      <Text style={teamLayout.muted}>{labels.joinHint}</Text>
      <TextInput
        accessibilityLabel={labels.address}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        editable={!busy}
        placeholder={labels.address}
        placeholderTextColor={colors.muted}
        style={teamLayout.input}
        value={address}
        onChangeText={setAddress}
      />
      <TextInput
        accessibilityLabel={labels.name}
        editable={!busy}
        maxLength={80}
        placeholder={labels.name}
        placeholderTextColor={colors.muted}
        style={teamLayout.input}
        value={name}
        onChangeText={setName}
      />
      <TextInput
        accessibilityLabel={labels.code}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!busy}
        maxLength={256}
        placeholder={labels.code}
        placeholderTextColor={colors.muted}
        secureTextEntry
        style={teamLayout.input}
        value={code}
        onChangeText={setCode}
      />
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        style={[teamLayout.button, disabled && teamLayout.disabled]}
        onPress={() => void submit()}
      >
        <Text style={teamLayout.buttonText}>{busy ? labels.connecting : labels.join}</Text>
      </Pressable>
    </View>
  );
}
