import { useState } from "react";
import { Button, TextInput, View } from "react-native";
import { useTeamTranslation } from "../i18n/team-translation";
import { teamLayout } from "./team-layout";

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

  return (
    <View style={teamLayout.section}>
      <TextInput
        accessibilityLabel={labels.address}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        editable={!busy}
        placeholder={labels.address}
        style={teamLayout.input}
        value={address}
        onChangeText={setAddress}
      />
      <TextInput
        accessibilityLabel={labels.name}
        editable={!busy}
        maxLength={80}
        placeholder={labels.name}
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
        secureTextEntry
        style={teamLayout.input}
        value={code}
        onChangeText={setCode}
      />
      <Button
        disabled={busy || !address.trim() || !name.trim() || !code.trim()}
        onPress={() => void submit()}
        title={busy ? labels.connecting : labels.join}
      />
    </View>
  );
}
